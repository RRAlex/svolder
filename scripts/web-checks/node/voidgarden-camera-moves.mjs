/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's camera moves (themes/voidgarden/motion.js, vj/timewarp.js, layers/whipblur.js,
// tsl/whipblur.js): the whip turns on a downbeat that carries a shot change and is a pass of its own; the roll hit starts the
// barrel from the hit and keeps the seeded barrel quiet; the race builds speed and opens the lens into a drop inside FOV_MAX;
// the rise climbs and comes back; the crash pushes onto the centre record's place and never nearer than its floor; Still and
// Calm hold. Run: node voidgarden-camera-moves.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme
// (the base, to see a case red).
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);

const { okLater: ok } = cases(process.argv[2]);

const motion = await load('motion.js');
const { createRig, FOV_MAX, WHIP_SHARE } = motion;
const { createTimewarp } = await load('vj/timewarp.js');
const { createV } = await load('vj/state.js');
const { createScenes, barOf } = await load('vj/scenes.js');
const state = await load('vj/state.js');
const hits = await load('tsl/hits.js');
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));
const blurTsl = await load('tsl/whipblur.js');
const { blurLayer, LIVE_S } = await load('layers/whipblur.js');
const { createTerrain } = await load('layers/land.js');
const { createFeed } = await load('scene-wire.js');
const { levelOf } = await load('layers/light-rig.js');
const { songOf } = await import(new URL('./fixtures/vj-songs.mjs', import.meta.url));

const DT = 1 / 30;
const liveV = (o = {}) => Object.assign(createV(), { level: 1, part: 'groove' }, o);

/** The rig stepped for `secs` seconds at 30 a second with a beat on every half second (beat numbers count up), `each(i, rig, ctx)`
 * after each step. `vj` null is the seeded flight alone. */
function drive(seed, secs, {
  vj = null, motionLevel = 'full', director = null, force = null, peaks = [], each = null,
} = {}) {
  const rig = createRig({ seed, force });
  const steps = Math.round(secs / DT);
  let beat = 0;
  for (let i = 0; i < steps; i++) {
    const events = [];
    const down = i % 15 === 0;
    if (down) events.push({ type: 'beat', beat: beat++, bpm: 120 });
    if (peaks.includes(i)) events.push({ type: 'peak' });
    rig.step(DT, {
      motion: motionLevel,
      features: { loud: 0.5, flux: 0.2 },
      director: typeof director === 'function' ? director(i) : director ?? { section: 'build', sections: 1 },
      events,
      vj,
      aspect: 1.6,
    });
    each?.(i, rig, { events, down: down && (beat - 1) % 4 === 0 });
  }
  return rig;
}

await ok('a_whip_starts_on_a_downbeat_with_a_shot_change_and_a_share_of_the_changes_are_whips', async () => {
  let starts = 0;
  let changes = 0;
  for (let seed = 1; seed <= 12; seed++) {
    let prevName = null;
    let prevWhip = 0;
    drive(seed, 240, {
      vj: liveV(),
      each(i, rig, c) {
        const name = rig.shotName();
        const changed = prevName !== null && name !== prevName;
        const whip = rig.u.whip;
        if (changed) changes++;
        if (prevWhip === 0 && whip !== 0) {
          starts++;
          assert.ok(c.down, `seed ${seed} step ${i}: a whip starts on a downbeat`);
          assert.ok(changed, `seed ${seed} step ${i}: a whip starts with a shot change`);
          assert.ok(Math.abs(whip) > 0.8, 'it starts near full rate');
        }
        prevName = name;
        prevWhip = whip;
      },
    });
  }
  assert.ok(starts >= 5, `whips happen (${starts})`);
  assert.ok(starts < changes * 0.9, `not every change is a whip (${starts} of ${changes})`);
  assert.ok(WHIP_SHARE > 0 && WHIP_SHARE < 1);
});

await ok('the_whip_blur_rate_decays_with_the_turn_and_follows_its_side', async () => {
  const rates = [];
  let dir = 0;
  const rig = createRig({ seed: 3, force: { cut: 'whip' } });
  // force.cut cuts on every peak: one peak, then the rate over the next 1.5 s
  for (let i = 0; i < 90; i++) {
    rig.step(DT, {
      motion: 'full', features: { loud: 0.5 }, director: { section: 'build', sections: 1 }, vj: liveV(), aspect: 1.6, events: i === 30 ? [{ type: 'peak' }] : [],
    });
    if (i >= 30) rates.push(rig.u.whip);
    if (i === 31) dir = Math.sign(rig.u.whip);
  }
  assert.ok(Math.abs(rates[1]) > 0.7 && dir !== 0);
  for (let i = 2; i < rates.length; i++) assert.ok(Math.abs(rates[i]) <= Math.abs(rates[i - 1]) + 1e-9 && Math.sign(rates[i]) === dir, 'it decays on one side');
  assert.ok(Math.abs(rates[rates.length - 1]) < 0.01, 'and ends');
});

await ok('without_a_live_vj_or_below_full_there_is_no_whip_no_race_and_the_seeded_path_is_flown', async () => {
  const none = (rig) => assert.ok(rig.u.whip === 0 && rig.u.race === 0, `${rig.u.whip} ${rig.u.race}`);
  for (let seed = 1; seed <= 4; seed++) {
    drive(seed, 120, { vj: null, each: (i, rig) => none(rig) });
    drive(seed, 120, { vj: liveV(), motionLevel: 'calm', each: (i, rig) => none(rig) });
    drive(seed, 120, { vj: liveV({ level: 0 }), motionLevel: 'still', each: (i, rig) => none(rig) });
    // a neutral V (vj:off) flies the path of no V at all, and V.level 0 the same with no cut
    for (const vj of [createV(), liveV({ level: 0 })]) {
      for (const force of [null, { shot: 'race' }]) {
        const a = [];
        const b = [];
        // (an intro: a build's seeded dolly zoom is the music's own move, which level 0 does not show)
        const director = { section: 'intro', sections: 1 };
        drive(seed, 120, { vj: null, force, director, each: (i, rig) => a.push(rig.cam.z, rig.cam.fov, rig.cam.roll) });
        drive(seed, 120, { vj, force, director, each: (i, rig) => { b.push(rig.cam.z, rig.cam.fov, rig.cam.roll); none(rig); } });
        // (a neutral V is the path of no V; level 0 also has no phrase snap, which no V has)
        if (vj.level === 1) assert.deepEqual(b, a, `seed ${seed}: the camera equals the one with no V`);
      }
    }
    drive(seed, 60, { vj: null, force: { shot: 'race' }, each: (i, rig) => none(rig) });
  }
});

await ok('the_roll_hit_turns_the_barrel_from_the_hit_and_the_seeded_barrel_stays_quiet_meanwhile', async () => {
  const roll = (extra = {}) => {
    const V = liveV();
    Object.assign(V.hit, { kind: 'roll', age: 0, dur: 4, k: 1, seed: 11 });
    const roll = [];
    drive(5, 4, { vj: V, force: { cut: 'barrel' }, peaks: [20, 45], ...extra, each: (i, rig) => roll.push(rig.cam.roll) });
    return roll;
  };
  const r = roll();
  const span = Math.max(...r) - Math.min(...r);
  assert.ok(span > 5.5, `a whole turn from the hit (${span.toFixed(2)})`);
  const dir = Math.sign(r[10] - r[0]);
  // the peaks (which cut a barrel under force.cut) do not restart it: the turn keeps going the same way past them
  for (let i = 11; i < 40; i++) assert.ok((r[i] - r[i - 1]) * dir > -0.05, `step ${i}: no restart (${r[i - 1].toFixed(2)} -> ${r[i].toFixed(2)})`);
  // no roll hit: the peak's own barrel cut is there (the control: it does restart / start)
  const control = [];
  drive(5, 4, { vj: liveV(), force: { cut: 'barrel' }, peaks: [20], each: (i, rig) => control.push(rig.cam.roll) });
  assert.ok(Math.max(...control) - Math.min(...control) > 5.5, 'the seeded barrel is untouched when no roll hit runs');
  // Calm and Still: the roll hit is jerky, never shown; and below Full no kick at all
  for (const level of ['calm', 'still']) {
    const V = liveV({ level: level === 'calm' ? 0.5 : 0 });
    Object.assign(V.hit, { kind: 'roll', age: 0, dur: 4, k: 1, seed: 11 });
    const rolls = [];
    drive(5, 4, { vj: V, motionLevel: level, each: (i, rig) => rolls.push(rig.cam.roll) });
    assert.ok(Math.max(...rolls) - Math.min(...rolls) < 1, `${level}: no turn`);
  }
  assert.ok(!hits.NO_BODY.includes('roll') && !hits.NO_BODY.includes('crash'), 'the bodies took their names off the list');
  assert.ok(!state.NO_BODY_MOMENTS.includes('rise'));
});

await ok('the_race_builds_speed_and_opens_the_lens_into_a_drop_and_stays_inside_fov_max', async () => {
  const flown = (tension, part = 'build', director = null, shot = 'race') => {
    let fov = 0;
    let maxFov = 0;
    let race = 0;
    const rig = drive(2, 10, {
      vj: liveV({ part, tension }), force: { shot }, director,
      each: (i, r) => { fov = r.cam.fov; maxFov = Math.max(maxFov, r.cam.fov); race = r.u.race; },
    });
    return { z: -rig.cam.z, fov, maxFov, race };
  };
  const calm = flown(0);
  const built = flown(1);
  assert.ok(built.race > 0.9 && calm.race === 0, `the charge follows the build (${built.race}, ${calm.race})`);
  assert.ok(built.z > calm.z * 1.15, `it flies further when charged (${built.z.toFixed(1)} vs ${calm.z.toFixed(1)})`);
  assert.ok(built.fov > calm.fov + 5, `the lens opens (${built.fov.toFixed(1)} vs ${calm.fov.toFixed(1)})`);
  assert.ok(built.maxFov <= FOV_MAX, 'inside FOV_MAX');
  // the pending drop charges it too, by how near the drop is
  const early = flown(0, 'groove', { section: 'build', sections: 1, pending: 'drop', pendingFor: 0.35 });
  const late = flown(0, 'groove', { section: 'build', sections: 1, pending: 'drop', pendingFor: 3.5 });
  assert.ok(early.race > 0.05 && early.race < 0.2 && late.race > 0.95, `the pending drop's approach (${early.race}, ${late.race})`);
  // another shot: no race charge, and the build's dolly zoom speeds it up while the lens narrows
  const skim = flown(1, 'build', null, 'skim');
  assert.equal(skim.race, 0);
  assert.ok(skim.z > flown(0, 'build', null, 'skim').z, 'a build speeds the others up');
  assert.ok(skim.fov < flown(0, 'build', null, 'skim').fov - 3, 'while the lens narrows');
});

// ---------------------------------------------------------------- the timewarp's rise and crash

const cam0 = () => ({
  x: 0, y: 6, z: 0, lookX: 0, lookY: 3.6, lookZ: -34, fov: 55, roll: 0, aspect: 1.6, dist: 1,
});
const warpStep = (tw, V, extra = {}) => tw.step(DT, {
  cam: cam0(), u: { time: 3, gt: 3, calm: 0 }, t: 3, V, events: [], director: { bpm: 120, beat: 8 }, ...extra,
});

await ok('the_rise_climbs_tips_the_view_down_and_comes_back_over_a_bar', async () => {
  const dur = 6;
  const at = (age, extra = {}, k = 1, level = 1) => {
    const tw = createTimewarp();
    const V = liveV({ level });
    Object.assign(V.moment, { kind: 'rise', age: 0, dur, k, seed: 0.3 });
    warpStep(tw, V, extra);
    V.moment.age = age;
    const out = warpStep(tw, V, extra);
    return { ...out.cam };
  };
  const live = cam0();
  const top = at(dur * 0.3 + 0.01);
  assert.ok(top.y - live.y >= 35.9 && top.y - live.y <= 56.1, `the climb (${top.y - live.y})`);
  assert.ok(top.lookY < live.lookY * 0.1 + 0.2 && top.lookZ > live.lookZ + 8, 'the view tips down onto the land ahead');
  assert.ok(top.fov > live.fov + 13 && top.fov <= live.fov + 14.01);
  const held = at(dur * 0.6);
  assert.ok(Math.abs(held.y - top.y) < 0.5, 'held at the top');
  const gone = at(dur);
  assert.ok(Math.abs(gone.y - live.y) < 1e-6 && Math.abs(gone.fov - live.fov) < 1e-6, 'back where the flight is');
  const back = at(dur - 1);
  assert.ok(back.y > live.y + 1 && back.y < top.y - 1, 'on its way down in the last bar');
  const half = at(dur * 0.3 + 0.01, {}, 0.5);
  assert.ok(Math.abs((half.y - live.y) - (top.y - live.y) * 0.5) < 0.5, 'Calm shows half');
  const off = at(dur * 0.3, {}, 1, 0);
  assert.ok(off.y === live.y && off.fov === live.fov, 'Still: the live pose');
  // quick: most of the climb is done in a third of the moment
  assert.ok(at(dur * 0.15).y - live.y > (top.y - live.y) * 0.3);
});

await ok('the_crash_pushes_onto_the_centre_records_place_and_never_nearer_than_its_floor', async () => {
  const hero = (z, hs = 2) => ({ hero: { x: 0, y: 3, z, hs } });
  const at = (p, subjects, k = 1, level = 1) => {
    const tw = createTimewarp();
    const V = liveV({ level });
    Object.assign(V.hit, { kind: 'crash', age: 0, dur: 0.5, k, seed: 4 });
    warpStep(tw, V, { subjects });
    V.hit.age = p * 0.5;
    return { ...warpStep(tw, V, { subjects }).cam };
  };
  const dist = (c, h) => Math.hypot(h.x - c.x, h.y - c.y, h.z - c.z);
  const live = cam0();
  const h = hero(-30).hero;
  const d0 = dist(live, h);
  const peak = at(0.2, hero(-30));
  assert.ok(dist(peak, h) < d0 * 0.45, `pushed most of the way (${dist(peak, h).toFixed(1)} of ${d0.toFixed(1)})`);
  assert.ok(peak.fov < live.fov - 11, 'the lens narrows');
  assert.ok(Math.hypot(peak.lookX - h.x, peak.lookY - h.y, peak.lookZ - h.z) < 1, 'looking at the centre piece');
  const done = at(1, hero(-30));
  assert.ok(Math.abs(done.z - live.z) < 1e-6 && Math.abs(done.fov - live.fov) < 1e-6, 'released at the hit\'s end');
  const rising = at(0.1, hero(-30));
  assert.ok(rising.z < live.z - 1 && rising.z > peak.z, 'a fast rise');
  const near = at(0.2, hero(-8));
  assert.ok(dist(near, hero(-8).hero) >= 7 - 1e-6, `never nearer than 7 units (${dist(near, hero(-8).hero)})`);
  assert.ok(at(0.2, null).z === live.z && at(0.2, hero(-30, 0)).z === live.z, 'no centre piece: nothing');
  assert.ok(Math.abs(at(0.2, hero(-30), 0.5).z - live.z) < Math.abs(peak.z - live.z) * 0.6, 'Calm pushes less');
  assert.ok(at(0.2, hero(-30), 1, 0).z === live.z, 'Still: the live pose');
  // over the ground: never under it
  const ground = { height: () => 30 };
  const over = at(0.2, hero(-30), 1, 1);
  assert.ok(over.y >= 0);
  const tw = createTimewarp();
  const V = liveV();
  Object.assign(V.hit, { kind: 'crash', age: 0, dur: 0.5, k: 1, seed: 4 });
  warpStep(tw, V, { subjects: hero(-30), terrain: ground });
  V.hit.age = 0.1;
  assert.ok(warpStep(tw, V, { subjects: hero(-30), terrain: ground }).cam.y >= 31.3 - 1e-9, 'kept over the ground');
});

// ---------------------------------------------------------------- the blur pass

await ok('the_blur_rate_and_the_race_charge_make_one_pure_answer_with_the_whip_first', async () => {
  const out = {};
  const get = (w, r) => ({ ...blurTsl.blurOf(w, r, out) });
  assert.deepEqual(get(0, 0), { kind: -1, amount: 0, dir: 1 });
  assert.deepEqual(get(-0.5, 0), { kind: 0, amount: 0.5, dir: -1 });
  assert.deepEqual(get(0.9, 0.8), { kind: 0, amount: 0.9, dir: 1 }, 'the whip wins while it turns');
  assert.deepEqual(get(0.005, 0.6), { kind: 1, amount: 0.6, dir: 1 });
  assert.equal(get(0, 3).amount, 1);
  assert.equal(JSON.stringify(get(0.3, 0)), JSON.stringify(get(0.3, 0)));
});

function blurRig({ history = true } = {}) {
  const log = [];
  const disposed = [];
  const renderer = {
    autoClear: true, toneMapping: 0, outputColorSpace: 'srgb', getDrawingBufferSize: (v) => v.set(1280, 800), render() {},
  };
  const prev = new T.RenderTarget(4, 4).texture;
  const ctx = {
    T, S, gpu: { renderer }, chainTextures: { prev, exposure: S.uniform(1), historyOn: history },
  };
  const layer = blurLayer(ctx);
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render(r) {
    log.push({ material: this.material, amount: layer.state.amount });
    r.render(this, this.camera);
  };
  const dispose = T.NodeMaterial.prototype.dispose;
  T.NodeMaterial.prototype.dispose = function d() { disposed.push(this); };
  const V = liveV();
  return {
    ctx, layer, log, disposed, V,
    frame: (u = {}, o = {}) => ({ dt: 0.5, vj: V, events: [], u: { whip: 0, race: 0, ...u }, ...o }),
    half: (u = {}, o = {}) => ({ dt: 0.5, vj: V, events: [{ type: 'beat', beat: 6 }], u: { whip: 0, race: 0, ...u }, ...o }),
    /** Live running for `LIVE_S` seconds, then the third beat of a bar: the pass is made. */
    made() {
      for (let t = 0; t < LIVE_S; t += 0.5) layer.update(this.frame());
      layer.update(this.half());
    },
    done() { T.QuadMesh.prototype.render = quadRender; T.NodeMaterial.prototype.dispose = dispose; },
  };
}

await ok('the_blur_pass_is_made_once_at_a_quiet_half_bar_after_live_running_warmed_and_the_first_shown_frame_builds_nothing', async () => {
  const r = blurRig();
  r.layer.build(1);
  r.layer.update(r.half());
  assert.equal(r.layer.state.made, 0, 'a half bar before the VJ has run a while makes nothing');
  r.layer.update(r.frame({ whip: 1 }));
  r.layer.over();
  assert.equal(r.layer.state.made, 0, 'a whip with no pass shows no blur and makes no pass on its own frame');
  assert.equal(r.log.length, 0);
  for (let t = 0; t < LIVE_S; t += 0.5) r.layer.update(r.frame());
  r.layer.update(r.frame({ whip: 1 }));
  assert.equal(r.layer.state.made, 0, 'not on a move\'s frame either: only a half bar makes it');
  r.layer.update(r.half());
  assert.equal(r.layer.state.made, 1);
  r.layer.over();
  assert.equal(r.log.length, 1, 'drawn once at no strength');
  assert.equal(r.log[0].amount, 0);
  assert.equal(r.layer.state.warmed, 1);
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.log.length, 1, 'not moving: nothing more is drawn');
  r.layer.update(r.frame({ whip: 1 }));
  r.layer.over();
  assert.equal(r.log.length, 2);
  assert.equal(r.log[1].material, r.log[0].material, 'the same pass, already drawn once');
  assert.ok(r.log[1].amount > 0.9 && r.layer.state.kind === 0);
  r.layer.update(r.frame({ race: 0.6 }));
  r.layer.over();
  assert.ok(r.layer.state.kind === 1 && Math.abs(r.layer.state.amount - 0.6) < 1e-9 && r.log.length === 3);
  assert.equal(r.layer.state.made, 1, 'one pass');
  r.done();
});

await ok('build_keeps_the_blur_pass_and_the_frame_after_it_makes_and_warms_nothing', async () => {
  const r = blurRig();
  r.layer.build(1);
  r.made();
  r.layer.over();
  const first = r.log[0].material;
  r.layer.build(2);
  r.layer.update(r.frame({ race: 0.8 }));
  assert.equal(r.layer.state.made, 1, 'a world change or a new track makes no second pass');
  assert.equal(r.layer.built, true);
  r.layer.over();
  assert.equal(r.log.length, 2, 'drawn at strength, not warmed again');
  assert.equal(r.log[1].material, first);
  assert.equal(r.log[1].amount, 0.8);
  assert.equal(r.disposed.length, 0);
  r.layer.dispose();
  assert.equal(r.disposed.length, 1, 'dispose lets it go');
  r.done();
});

await ok('the_blur_is_never_made_for_a_neutral_v_level_0_no_v_or_a_chain_with_no_history_and_is_dimmed_under_a_frame_hit', async () => {
  for (const make of [(r) => { r.V.part = null; }, (r) => { r.V.level = 0; }]) {
    const r = blurRig();
    make(r);
    r.layer.build(1);
    for (let t = 0; t < 6; t += 0.5) r.layer.update(r.frame({ whip: 1 }));
    r.layer.update(r.half({ whip: 1 }));
    assert.equal(r.layer.state.made, 0, 'a neutral V or level 0 makes nothing');
    r.done();
  }
  const none = blurRig();
  none.layer.build(1);
  for (let t = 0; t < 6; t += 0.5) none.layer.update({ dt: 0.5, events: [{ type: 'beat', beat: 6 }], u: { whip: 1, race: 1 } });
  assert.equal(none.layer.state.made, 0, 'no V (a still, a frame of a seed): nothing is made');
  none.done();
  const old = blurRig({ history: false });
  old.layer.build(1);
  old.made();
  old.layer.over();
  old.layer.update(old.frame({ whip: 1 }));
  old.layer.over();
  assert.equal(old.log.length, 0, 'the chain keeps no previous picture: nothing is drawn');
  old.done();
  const under = blurRig();
  under.layer.build(1);
  under.made();
  under.layer.over();
  under.layer.update(under.frame({ whip: 1 }));
  const plain = under.layer.state.amount;
  Object.assign(under.V.hit, { kind: 'white', age: 0.1, dur: 0.5, k: 1 });
  under.layer.update(under.frame({ whip: 1 }));
  assert.ok(under.layer.state.amount < plain * 0.5 && under.layer.state.amount > 0, 'a frame hit keeps the picture its own');
  // the strobe run and the camera flash set the picture's light too (they are not in FRAME_KINDS)
  for (const kind of ['strobe-run', 'camflash']) {
    Object.assign(under.V.hit, { kind, age: 0.1, dur: 0.5, k: 1 });
    under.layer.update(under.frame({ whip: 1 }));
    assert.ok(under.layer.state.amount < plain * 0.5 && under.layer.state.amount > 0, `${kind} keeps the picture its own`);
  }
  // the frame moments (V.moment, not hits): a blackout (the fog of war) dims it, an inverse flips it
  under.V.hit.kind = null;
  Object.assign(under.V.moment, { kind: 'blackout', age: 0.5, dur: 2, k: 1 });
  under.layer.update(under.frame({ whip: 1 }));
  assert.equal(under.layer.state.amount, 0, 'a blackout leaves no blur');
  Object.assign(under.V.moment, { kind: 'inverse', age: 0.5, dur: 2, k: 1 });
  under.layer.update(under.frame({ whip: 1 }));
  assert.ok(under.layer.state.amount < plain * 0.5 && under.layer.state.amount > 0, 'an inverse dims the blur');
  under.V.moment.kind = null;
  under.done();
});

await ok('the_blur_material_is_blended_over_with_no_depth_and_reads_the_previous_picture', async () => {
  const prev = new T.RenderTarget(4, 4).texture;
  const { material, uniforms } = blurTsl.createBlurMaterial({ T, S, prev, exposure: S.uniform(1) });
  assert.ok(material.transparent && !material.depthTest && !material.depthWrite && material.blending === T.AdditiveBlending);
  assert.equal(uniforms.amount.value, 0);
  assert.equal(uniforms.kind.value, -1);
  const src = (await import('node:fs')).readFileSync(new URL('tsl/whipblur.js', THEME), 'utf8');
  assert.ok(/y down/.test(src), 'it states its y convention');
});

await ok('the_blur_pass_is_in_the_layer_list_before_the_cover_lens_and_not_in_the_post_files', async () => {
  const { ORDER } = await load('layers.js');
  assert.ok(ORDER.indexOf('whipblur') >= 0 && ORDER.indexOf('whipblur') < ORDER.indexOf('coverlens') && ORDER.indexOf('coverlens') < ORDER.indexOf('post'));
  const { readFileSync } = await import('node:fs');
  for (const f of ['tsl/post.js', 'tsl/hits.js', 'tsl/moments.js', 'tsl/lens.js']) {
    assert.ok(!/whipblur|blurOf|u\.whip/.test(readFileSync(new URL(f, THEME), 'utf8')), `${f} has no blur`);
  }
});

await ok('a_live_drop_never_whips_off_a_downbeat_the_seeded_drop_whip_is_left_out_and_the_word_still_cuts_one', async () => {
  let starts = 0;
  let drops = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let prevWhip = 0;
    let was = null;
    drive(seed, 140, {
      vj: liveV(),
      director: (i) => ({ section: Math.floor(i / 150) % 2 ? 'drop' : 'build', sections: Math.floor(i / 150) + 1 }),
      each(i, rig, c) {
        if (i % 150 === 0 && Math.floor(i / 150) % 2) drops++;
        const { x, y, z } = rig.cam;
        if (prevWhip === 0 && rig.u.whip !== 0) {
          // (a look back that loses its place to a hill goes home at once, from beyond the centre piece and at the whip's middle)
          if (!c.down && Math.abs(rig.u.whip) < 0.5) assert.ok(Math.hypot(x - was.x, y - was.y, z - was.z) > 20, `seed ${seed} step ${i}: the way home of a look back`);
          else {
            starts++;
            assert.ok(c.down, `seed ${seed} step ${i}: a whip starts on a downbeat`);
          }
        }
        prevWhip = rig.u.whip;
        was = { x, y, z };
      },
    });
  }
  assert.ok(drops > 10 && starts > 0);
  // the control: a neutral V keeps the seeded drop cuts (some are whips) and the forced word whips on the change
  let seeded = 0;
  for (let seed = 1; seed <= 40; seed++) {
    drive(seed, 40, {
      vj: createV(),
      director: (i) => ({ section: i < 150 ? 'build' : 'drop', sections: i < 150 ? 1 : 2 }),
      // (the drop's seeded cut waits for the next downbeat, within CUT_ARM_S)
      each: (i, rig, c) => { if (i >= 150 && i <= 190 && rig.u.whip !== 0) seeded++; if (i >= 150 && i < 180) assert.equal(rig.u.whip, 0, 'not before the downbeat'); },
    });
  }
  const forced = drive(3, 8, {
    vj: liveV(), force: { cut: 'whip' }, peaks: [30], each: (i, rig) => { if (i === 30) assert.ok(Math.abs(rig.u.whip) > 0.8, 'cut:whip still whips under a live V'); },
  });
  assert.ok(forced && seeded > 0, `a neutral V flies the seeded drop whips (${seeded} whip frames at the drop)`);
});

await ok('a_camera_moment_that_holds_the_pose_has_no_whip_or_race_blur_and_a_crash_lands_on_its_pose', async () => {
  const live = { whip: 0.9, race: 0.6 };
  const at = (moment, hit = null, age = 1) => {
    const tw = createTimewarp();
    const V = liveV();
    if (moment) Object.assign(V.moment, { kind: moment, age: 0, dur: 4, k: 1, seed: 0.3 });
    if (hit) Object.assign(V.hit, { kind: hit, age: 0, dur: 0.5, k: 1, seed: 3 });
    const extra = { subjects: { hero: { x: 0, y: 3, z: -30, hs: 2 } } };
    const input = () => ({ cam: cam0(), u: { time: 3, gt: 3, calm: 0, ...live }, t: 3, V, events: [], director: { bpm: 120, beat: 8 }, ...extra });
    tw.step(DT, input());
    V.moment.age = age;
    if (hit) V.hit.age = 0.1;
    return tw.step(DT, input());
  };
  for (const moment of ['bullet', 'rise', 'planet']) {
    const out = at(moment);
    assert.ok(out.u.whip === 0 && out.u.race === 0, `${moment}: no blur inputs while it holds the pose`);
  }
  assert.ok(at(null).u.whip === 0.9 && at(null).u.race === 0.6, 'without a moment the rig\'s values pass');
  const rise = at('rise', null, 1.3).cam;
  const crashed = at('rise', 'crash', 1.3).cam;
  assert.ok(Math.hypot(crashed.x - rise.x, crashed.y - rise.y, crashed.z - rise.z) > 3, 'the crash moves the camera during a rise');
});

await ok('the_live_race_the_rise_and_the_crash_keep_the_clearance_and_the_hero_in_view_over_the_real_terrain_seeds', async () => {
  const seeds = Number(process.env.VG_SEEDS ?? 8);
  const worst = { under: 99, wall: -99, hero: -99 };
  const ring = [[3, 0], [-3, 0], [0, 3], [0, -3]];
  for (let seed = 1; seed <= seeds; seed++) {
    const terrain = createTerrain(seed);
    const rig = createRig({ seed, force: { shot: 'race' } });
    const tw = createTimewarp();
    const V = liveV({ part: 'build', tension: 1 });
    let beat = 0;
    for (let i = 0; i < 30 * 40; i++) {
      const events = i % 15 === 0 ? [{ type: 'beat', beat: beat++, bpm: 120 }] : [];
      // a rise from 8 s, a crash from 20 s, each once
      const second = i / 30;
      if (second >= 8 && second < 14) Object.assign(V.moment, { kind: 'rise', age: second - 8, dur: 6, k: 1, seed: 0.3 }); else V.moment.kind = null;
      if (second >= 20 && second < 20.5) Object.assign(V.hit, { kind: 'crash', age: second - 20, dur: 0.5, k: 1, seed: 3 }); else V.hit.kind = null;
      const director = { section: 'build', sections: 1, bpm: 120, beat: beat };
      rig.step(1 / 30, {
        motion: 'full', aspect: 1.6, terrain, features: { loud: 0.5, flux: 0.2 }, director, events, vj: V,
      });
      const c = rig.cam;
      const hx = (terrain.flightX ?? terrain.riverX)(c.anchorZ - 23);
      const hy = Math.max(Math.max(terrain.height(hx, c.anchorZ - 23), 0) + 4.1, c.anchorY * 0.35 + 4.1) + 0.6;
      const out = tw.step(1 / 30, {
        cam: c, u: rig.u, t: second, V, events, director, terrain, subjects: { hero: { x: hx, y: hy, z: c.anchorZ - 23, hs: 2 } },
      });
      const k = out.cam;
      assert.ok(Number.isFinite(k.x + k.y + k.z + k.lookX + k.lookY + k.lookZ + k.fov + k.roll), 'finite');
      worst.under = Math.min(worst.under, k.y - Math.max(terrain.height(k.x, k.z), 0));
      for (const [ox, oz] of ring) worst.wall = Math.max(worst.wall, Math.max(terrain.height(k.x + ox, k.z + oz), 0) - k.y);
      // the hero in view: the angle between the look direction and the way to the hero, half the lens at most (the rise tips down
      // onto the land and keeps the hero inside the wide lens it opens)
      const lx = k.lookX - k.x; const ly = k.lookY - k.y; const lz = k.lookZ - k.z;
      const px = hx - k.x; const py = hy - k.y; const pz = (c.anchorZ - 23) - k.z;
      const ang = Math.acos(Math.max(-1, Math.min(1, (lx * px + ly * py + lz * pz) / (Math.hypot(lx, ly, lz) * Math.hypot(px, py, pz) || 1)))) * 180 / Math.PI;
      worst.hero = Math.max(worst.hero, ang - k.fov / 2);
    }
  }
  assert.ok(worst.under >= 1.3 - 1e-6, `never under the ground (${worst.under})`);
  assert.ok(worst.wall <= 1, `no ground above the camera within 3 units (${worst.wall})`);
  assert.ok(worst.hero <= 2, `the centre piece stays inside the frame, the rise and the crash too (${worst.hero})`);
  if (process.env.VG_NUMBERS) console.log(JSON.stringify(worst));
});

// ---------------------------------------------------------------- the faster camera (speed, lens, cuts, shots, the land at speed)

/** A music fixture: beats at `bpm` (beat numbers count up, `bars` bars of four), a peak on every downbeat when `peaks`, a kick
 * on every beat when `kicks`; `after` steps with nothing in the events. Calls `each(i, rig, events)` after each step. */
function music(seed, {
  bpm = 120, bars = 16, peaks = true, kicks = true, beats = true, motionLevel = 'full', section = () => 'build', loud = 0.7, stopAt = Infinity,
  rings, tail = 0, each = null, force = null, vj = null,
} = {}) {
  const rig = createRig({ seed, force });
  const scenes = createScenes({ seed });
  const stepsPerBeat = (60 / bpm) / DT;
  const total = Math.round(bars * 4 * stepsPerBeat) + tail;
  let beat = 0;
  // the director's beat phase (a beat event nudges it to the nearest beat)
  let phase = 0;
  let next = 0;
  let sections = 0;
  let last = '';
  for (let i = 0; i < total; i++) {
    const events = [];
    phase += (DT * bpm) / 60;
    if (i < stopAt && i >= next) {
      next += stepsPerBeat;
      phase += (Math.round(phase) - phase) * 0.35;
      if (beats) events.push({ type: 'beat', beat, bpm });
      if (kicks) events.push({ type: 'kick', amp: 0.8 });
      if (peaks && beat % 4 === 0) events.push({ type: 'peak' });
      beat++;
    }
    const sec = section(i, beat);
    if (sec !== last) {
      sections++;
      last = sec;
      if (i < stopAt) events.push({ type: 'section', section: sec, flash: sec === 'drop' });
    }
    scenes.step(DT, events, phase, {
      active: i < stopAt, section: sec, pending: null, leadBars: 0,
    });
    rig.step(DT, {
      motion: motionLevel,
      features: { loud: i < stopAt ? loud : 0.05, flux: 0.2 },
      director: { section: sec, sections, bpm, beat: phase },
      events,
      aspect: 1.6,
      budget: rings === undefined ? undefined : { rings },
      vj,
      scenes,
    });
    each?.(i, rig, events, scenes, phase);
  }
  return rig;
}

/** The speed factor the flight shows: its speed over the loudness' base (Full). */
const speedo = (loud) => (rig) => rig.flightV() / (5 + 11 * loud);

await ok('the_speed_follows_tempo_and_energy_from_100_bpm_between_the_floor_and_the_ceiling', async () => {
  // (the plain factor's own law, the setting `fly:now`; the settings that fly by the music are voidgarden-flight-speed.mjs's)
  // the behaviour first, through the camera alone: a plain flight on a drop covers about twice the loudness' distance (1.3 times before)
  {
    const zs = [];
    music(5, {
      bpm: 120, loud: 0.5, bars: 12, peaks: false, kicks: false, section: () => 'drop', force: { shot: 'plain', fly: 'now' }, each: (i, r) => zs.push(r.cam.z),
    });
    const factor = (zs[zs.length - 31] - zs[zs.length - 1]) / (5 + 11 * 0.5);
    assert.ok(factor >= 1.9 && factor <= 2.4, `a drop flies at about 2 times the plain pace (${factor.toFixed(2)})`);
  }
  const { SPEED_MIN, SPEED_MAX, SPEED_WEAK, tempoGain, speedCap, TEMPO_FROM } = motion;
  // the pure table: nothing under 100 bpm or without energy, rising from 100 toward 130 and beyond, never past the ceiling
  assert.equal(tempoGain(90, 1), 1);
  assert.equal(tempoGain(TEMPO_FROM, 1), 1);
  assert.equal(tempoGain(140, 0), 1);
  assert.equal(tempoGain(0, 1), 1);
  let was = 1;
  for (let bpm = 100; bpm <= 200; bpm += 5) {
    const g = tempoGain(bpm, 1);
    assert.ok(g >= was - 1e-9, `rising with the tempo (${bpm}: ${g})`);
    was = g;
  }
  assert.ok(tempoGain(130, 1) >= 1.3 && tempoGain(170, 1) >= 1.7 && tempoGain(170, 0.5) < tempoGain(170, 1), 'faster toward 130 and beyond, with energy');
  assert.equal(speedCap(1), SPEED_MAX);
  assert.equal(speedCap(0.4), SPEED_WEAK);
  assert.ok(SPEED_MIN === 0.8 && SPEED_MAX >= 3.5 && SPEED_MAX <= 4, 'the floor and ceiling are the spec\'s');
  // the flight: after a 20 s run the rig's speed factor (the shot's base, the tempo's gain, the factor under the ceiling) per (bpm, loudness)
  const steady = (bpm, loud, section = 'build', rings) => {
    // (the closest the flight comes to the factor in the last 10 s: a new shot's own speed eases in after its change)
    let gap = 9;
    const rig = music(5, {
      bpm, loud, bars: 20 * bpm / 240, peaks: false, kicks: false, section: () => section, rings, force: { shot: 'aerial', fly: 'now' },
      each: (i, r) => { if (i > 30 * 10) gap = Math.min(gap, Math.abs(r.flightV() / (5 + 11 * loud) - r.pace().speed)); },
    });
    return { ...rig.pace(), gap };
  };
  const slow = steady(90, 0.9);
  const mid = steady(125, 0.9);
  const fast = steady(170, 0.9);
  assert.ok(slow.speed >= SPEED_MIN - 1e-9, `the floor: an aerial keeps its forward drift (${slow.speed.toFixed(2)})`);
  assert.equal(slow.gain, 1, 'under 100 bpm no gain');
  assert.ok(mid.gain > 1.15 && mid.gain < fast.gain, `faster from about 100 bpm with energy (${mid.gain.toFixed(2)})`);
  assert.ok(fast.gain > 1.5, `ramping further toward 130 and beyond (${fast.gain.toFixed(2)})`);
  assert.ok(fast.gap < 0.05, `the flight reaches the factor (${fast.gap.toFixed(3)})`);
  assert.equal(steady(170, 0.1).gain, 1, 'no energy, no tempo gain');
  const drop = steady(120, 0.5, 'drop');
  assert.ok(drop.base >= 1.99 && drop.base <= 2.2, `a drop's base is about 2 (${drop.base.toFixed(2)})`);
  const brk = steady(80, 0.5, 'break');
  assert.ok(brk.speed >= SPEED_MIN - 1e-9 && brk.speed < 1.3, `a break keeps its floor and glides (${brk.speed.toFixed(2)})`);
  // the ceiling holds on the hardest music, a lower one on the land budget's weakest step
  for (const [rings, cap] of [[1, SPEED_MAX], [0.4, SPEED_WEAK]]) {
    const read = speedo(1);
    let top = 0;
    music(9, {
      bpm: 175, loud: 1, bars: 30, section: () => 'drop', rings, force: { shot: 'race', fly: 'now' },
      each: (i, rig) => { top = Math.max(top, read(rig)); },
    });
    assert.ok(top <= cap + 1e-6 && top > cap * 0.8, `rings ${rings}: the ceiling ${cap} holds and is reached (${top.toFixed(3)})`);
  }
});

await ok('the_lens_spans_a_telephoto_to_a_wide_and_a_kick_punches_it_only_while_kicks_come', async () => {
  // the punch: a kick opens the lens and it settles within half a second; Calm half, Still none; no kick, no punch
  const punchOf = (motionLevel, withKick) => {
    const fov = [];
    const rig = createRig({ seed: 2, force: { shot: 'plain' } });
    for (let i = 0; i < 90; i++) {
      rig.step(DT, {
        motion: motionLevel, aspect: 1.6, features: { loud: 0.4 }, director: { section: 'build', sections: 1 },
        events: i === 45 && withKick ? [{ type: 'kick', amp: 1 }] : [],
      });
      fov.push(rig.cam.fov);
    }
    return { rise: Math.max(...fov.slice(45, 50)) - fov[44], settled: Math.abs(fov[89] - fov[44]) };
  };
  const full = punchOf('full', true);
  const calm = punchOf('calm', true);
  const still = punchOf('still', true);
  assert.ok(full.rise > 3, `a hard kick punches the lens on Full (${full.rise.toFixed(2)})`);
  assert.ok(calm.rise > 0.4 * full.rise && calm.rise < 0.7 * full.rise, `Calm shows about half (${calm.rise.toFixed(2)})`);
  assert.ok(still.rise < 1e-6, 'Still none');
  assert.ok(full.settled < 0.5, `it settles (${full.settled.toFixed(2)})`);
  assert.ok(punchOf('full', false).rise < 0.05, 'no kick, no punch');
  const { LENS_RANGE } = motion;
  let lo = 999;
  let hi = 0;
  music(4, {
    bars: 48, bpm: 128, section: (i) => (['intro', 'build', 'drop', 'break'][Math.floor(i / 200) % 4]),
    each: (i, rig) => {
      lo = Math.min(lo, rig.cam.fov);
      hi = Math.max(hi, rig.cam.fov);
    },
  });
  assert.ok(lo >= LENS_RANGE[0] && hi <= LENS_RANGE[1], `the lens stays in its range (${lo.toFixed(1)}..${hi.toFixed(1)})`);
  assert.ok(lo < 42 && hi > 85, `from a telephoto to a wide (${lo.toFixed(1)}..${hi.toFixed(1)})`);
});

await ok('a_loud_passage_at_175_bpm_cuts_at_most_once_in_4_bars_on_a_downbeat_and_the_beatless_one_never_cuts', async () => {
  const { CUT_BEATS, songOf } = motion;
  let cutty = 0;
  let total = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const rig = music(seed, {
      bpm: 175, bars: 48, section: (i) => (Math.floor(i / 330) % 2 ? 'drop' : 'build'), loud: 0.9,
    });
    const log = rig.cuts();
    total += log.length;
    if (songOf(seed).cutRate > 0.45) cutty += log.length;
    for (let i = 0; i < log.length; i++) {
      assert.ok(log[i] % 4 === 0, `seed ${seed}: a cut lands on a downbeat (beat ${log[i]})`);
      if (i) assert.ok(log[i] - log[i - 1] >= CUT_BEATS, `seed ${seed}: 4 bars between cuts (${log[i - 1]} -> ${log[i]})`);
    }
  }
  assert.ok(total >= 24 && cutty >= 6, `the fixture does cut, so the spacing is tested (${total} cuts, ${cutty} on the cut-happy songs)`);
  // a beatless passage: peaks and sections still come, no beat events: no cut and no kick of a cut
  for (let seed = 1; seed <= 12; seed++) {
    let whip = 0;
    const rig = music(seed, {
      bpm: 120, bars: 48, beats: false, kicks: false, peaks: false, loud: 0.9, section: (i) => (Math.floor(i / 300) % 2 ? 'drop' : 'build'),
      each: (i, r) => { whip = Math.max(whip, Math.abs(r.u.whip)); },
    });
    // peaks with no beats between them
    const noisy = createRig({ seed });
    for (let i = 0; i < 30 * 90; i++) {
      noisy.step(DT, {
        motion: 'full', aspect: 1.6, features: { loud: 0.9 }, director: { section: i % 400 < 200 ? 'drop' : 'build', sections: 1 + Math.floor(i / 200) },
        events: i % 20 === 0 ? [{ type: 'peak' }] : [],
      });
      whip = Math.max(whip, Math.abs(noisy.u.whip));
    }
    assert.equal(rig.cuts().length + noisy.cuts().length, 0, `seed ${seed}: no cut from noise`);
    assert.equal(whip, 0, `seed ${seed}: no whip from noise`);
  }
});

await ok('nothing_punches_cuts_or_gains_speed_once_the_events_stop_even_mid_burst', async () => {
  for (const seed of [3, 7, 11]) {
    let atStop = 0;
    const fovs = [];
    const read = speedo(0.05);
    let top = 0;
    const stopAt = 30 * 20;
    const rig = music(seed, {
      bpm: 175, bars: 40, section: () => 'drop', loud: 0.9, stopAt, tail: 30 * 12,
      each: (i, r) => {
        if (i === stopAt - 1) atStop = r.cuts().length;
        // (a vertigo is a seeded move of the shot, not a hit of the music)
        if (i > stopAt + 40) fovs.push(r.vertigo() > 0 ? NaN : r.cam.fov);
        const f = read(r);
        if (i > stopAt + 30 * 6) top = Math.max(top, f);
      },
    });
    assert.equal(rig.cuts().length, atStop, `seed ${seed}: no cut after the events stop`);
    let step = 0;
    for (let i = 1; i < fovs.length; i++) if (!Number.isNaN(fovs[i] + fovs[i - 1])) step = Math.max(step, Math.abs(fovs[i] - fovs[i - 1]));
    assert.ok(step < 0.4, `seed ${seed}: the lens only eases, no punch in a step (${step.toFixed(2)} degrees)`);
    assert.ok(top < 1.6 * 2.6, `seed ${seed}: the tempo's gain unwinds (${top.toFixed(2)})`);
  }
});

await ok('motion_still_has_no_punch_cut_or_dolly_and_calm_no_cut', async () => {
  for (const level of ['still', 'calm']) {
    for (const seed of [2, 6]) {
      let whip = 0;
      const rig = music(seed, {
        bpm: 175, bars: 32, motionLevel: level, section: (i) => (Math.floor(i / 300) % 2 ? 'drop' : 'build'), loud: 0.9,
        each: (i, r) => { whip = Math.max(whip, Math.abs(r.u.whip)); },
      });
      assert.equal(rig.cuts().length, 0, `${level}: no cut`);
      assert.equal(whip, 0, `${level}: no whip`);
    }
  }
  // Still: the same run with and without its events moves the lens by nothing (no punch, no dolly)
  const run = (events) => {
    const rig = createRig({ seed: 8 });
    const out = [];
    for (let i = 0; i < 30 * 30; i++) {
      rig.step(DT, {
        motion: 'still', aspect: 1.6, features: { loud: 0.7 }, director: { section: 'build', sections: 1, bpm: 150 },
        events: events && i % 15 === 0 ? [{ type: 'beat', beat: i / 15, bpm: 150 }, { type: 'kick', amp: 1 }, { type: 'peak' }] : [],
      });
      out.push(rig.cam.fov);
    }
    return out;
  };
  const a = run(true);
  const b = run(false);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, `Still's lens ignores the music's events (${i})`);
});

await ok('shots_change_on_the_scene_clocks_bars_a_section_at_beat_38_gives_the_same_bars_as_its_boundaries', async () => {
  // a section starts at beat 38 (mid-bar: the director's beat phase puts its first bar line at 40): the scene clock counts bars from it
  // (a boundary every 8 bars: 40, 72, 104) and a shot change may come on every fourth bar of those (40, 56, 72, ...), never on a global beat % 16
  let changes = 0;
  const bars = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    let name = null;
    music(seed, {
      bpm: 128, bars: 34, loud: 0.7, peaks: false, kicks: false, section: (i, beat) => (beat < 39 ? 'build' : 'groove'),
      each: (i, r, events, scenes, phase) => {
        const now = r.shotName();
        const bar = events.some((e) => e.type === 'beat' && barOf(phase));
        const sectionNow = events.some((e) => e.type === 'section');
        if (name !== null && now !== name && !sectionNow && Math.round(phase) >= 40) {
          changes++;
          const at = Math.round(phase);
          bars.add(at);
          assert.ok(bar, `seed ${seed} step ${i}: a shot changes on a bar line (beat ${at})`);
          assert.equal((at - 40) % 16, 0, `seed ${seed}: a shot changes on a fourth bar of the section (beat ${at})`);
        }
        name = now;
      },
    });
  }
  // (a world takes four shots at most, and this one lasts longer than the scene clock's: its last shot stays)
  assert.ok(changes >= 20, `shots do change (${changes} changes at beats ${[...bars].sort((a, b) => a - b).join(', ')})`);
});

await ok('a_world_takes_3_to_4_shots_on_the_scene_clock_at_128_and_174_bpm_over_30_seeds', async () => {
  const table = [];
  for (const bpm of [128, 174]) {
    const per = [];
    for (let seed = 1; seed <= 30; seed++) {
      // the conductor's side of it: a world is due on the scene clock, changes (a journey that lands) and the scene clock begins the next
      const V = liveV({ part: 'groove' });
      V.journey.kind = null;
      const worlds = [];
      let count = 0;
      let name = null;
      let journey = 0;
      music(seed, {
        bpm, bars: 90, loud: 0.7, peaks: false, kicks: false, section: () => 'groove', vj: V,
        each: (i, r, events, scenes) => {
          if (journey > 0) {
            journey--;
            if (journey === 0) {
              V.journey.kind = null;
              name = null; // the landing's pick is the world's first shot
            }
            return;
          }
          if (scenes.barStarted && scenes.due('groove')) {
            scenes.changed();
            V.journey.kind = 'tunnel';
            journey = 2;
            worlds.push(count);
            count = 0;
            return;
          }
          const now = r.shotName();
          if (now !== name) count++;
          name = now;
        },
      });
      per.push(...worlds.slice(0, 2));
    }
    const lo = Math.min(...per);
    const hi = Math.max(...per);
    const n3 = per.filter((c) => c === 3).length;
    table.push(`${bpm} bpm: ${per.length} worlds over 30 seeds, shots per world ${lo}-${hi}: 3 shots x ${n3}, 4 shots x ${per.length - n3 - per.filter((c) => c !== 3 && c !== 4).length}, mean ${(per.reduce((a, b) => a + b, 0) / per.length).toFixed(2)}`);
    const few = per.filter((c) => c === 2).length;
    assert.ok(per.length >= 40 && lo >= 2 && hi <= 4 && few <= per.length * 0.1, `${bpm} bpm: a world takes 3 or 4 shots, now and then 2 (${per.join(' ')})`);
  }
  console.log(table.join('\n'));
});

await ok('a_world_takes_3_to_4_shots_through_the_real_conductor_on_the_fixture_songs_whatever_its_length', async () => {
  // the real director, VJ and scene clock walk the fixture songs (edm, flat, dense at 90 to 175 bpm, 30 seeds, 220 bars); the rig
  // flies each; a world is the stretch between two world changes (the switch of a journey or a warp), its shots the shots begun in it
  // (a passage that ends in the flight out of it has the flight's own move besides: `flown` counts those with 2 shots)
  const rows = { '12-15': [], '16-19': [], '20-24': [] };
  let flown = 0;
  const bucket = (bars) => (bars < 16 ? '12-15' : bars < 20 ? '16-19' : '20-24');
  const level = levelOf('full');
  for (const kind of ['edm', 'flat', 'dense']) {
    for (let seed = 1; seed <= 30; seed++) {
      const song = songOf(kind, { seed, bars: 220, bpm: 90 + Math.round(((seed - 1) * 85) / 29) });
      const feed = createFeed({ force: null });
      const rig = createRig({ seed: 12.34 });
      feed.director.state.seed = 12.34;
      const barS = 240 / song.bpm;
      let from = null;
      const shots = {};
      for (const st of song.steps(30)) {
        const evs = feed.director.step(st.dt, { frame: st.frame, raw: st.raw, values: st.values, now: st.t * 1000, offsetMs: 0, mute: false, pause: false });
        let jumped = false;
        const { kind: move, reverse } = feed.vj.V.journey;
        feed.vj.step(st.dt, {
          director: feed.director.state, values: st.values, events: evs, level, afford: { drift: 1, vjfx: true }, wallMs: st.t * 1000,
          jump: (i, c) => { feed.director.jump(i, c); jumped = true; },
        });
        const before = rig.shotCount();
        rig.step(st.dt, { motion: 'full', features: st.values, director: feed.director.state, events: evs, vj: feed.vj.V, aspect: 1.6, scenes: feed.vj.scenes });
        // a shot belongs to the scene the clock is in when it begins (a world's first shot, the landing's, begins in the step of its switch)
        const id = feed.vj.scenes.scenes;
        shots[id] = (shots[id] ?? 0) + rig.shotCount() - before;
        if (jumped) {
          if (from !== null) rows[bucket((st.t - from) / barS)].push(shots[id - 1] ?? 0);
          if (from !== null && move === 'approach' && reverse === true && shots[id - 1] === 2) flown++;
          from = st.t;
        }
      }
    }
  }
  const lines = [];
  let all = 0;
  let two = 0;
  const bad = [];
  for (const [name, per] of Object.entries(rows)) {
    const counts = {};
    for (const c of per) counts[c] = (counts[c] ?? 0) + 1;
    all += per.length;
    // the shot's end and a section start are on the 4-bar phrase grid and a landing's shot starts off it
    for (const c of per) {
      if (c < 2 || c > 4) bad.push(`${name}: ${c}`);
      if (c === 2) two++;
    }
    lines.push(`  ${name} bars: ${per.length} worlds, shots ${JSON.stringify(counts)}, mean ${(per.reduce((a, b) => a + b, 0) / Math.max(1, per.length)).toFixed(2)}`);
  }
  lines.push(`  2 shots: ${two}, ${flown} of them before the flight out of a passage`);
  console.log(lines.join('\n'));
  assert.ok(all >= 400, `${all} worlds walked`);
  assert.equal(bad.length, 0, `${bad.length} worlds take too few or too many shots (3 or 4, now and then 2): ${bad.slice(0, 8).join(', ')}`);
  assert.ok(two - flown <= all * 0.1, `${two} of ${all} worlds take 2 shots only, ${flown} of them before a flight out`);
});

await ok('the_part_word_holds_the_camera_in_a_song_part_for_a_still', async () => {
  const { debugOf } = await load('debug.js');
  assert.deepEqual(debugOf('?vg-debug=part:drop,shot:skim').camera, { shot: 'skim', cut: false, part: 'drop' });
  assert.equal(debugOf('?vg-debug=part:drop').unknown.length, 0);
  assert.deepEqual(debugOf('?vg-debug=part:bridge').unknown, ['part:bridge']);
  const held = (part, secs = 20) => {
    const rig = createRig({ seed: 7, force: { part, fly: 'now' } });
    for (let i = 0; i < 30 * secs; i++) rig.step(DT, { motion: 'full', aspect: 1.6, features: { loud: 0.5 }, events: [] });
    return { fov: rig.cam.fov, v: rig.flightV() };
  };
  const drop = held('drop');
  const brk = held('break');
  const build = held('build');
  assert.ok(drop.fov > 80 && drop.v / 10.5 >= 1.8, `a drop is wide and fast (${drop.fov.toFixed(1)}, ${(drop.v / 10.5).toFixed(2)})`);
  assert.ok(brk.fov < 42, `a break is a telephoto (${brk.fov.toFixed(1)})`);
  assert.ok(build.v > held('build', 1).v * 0.99 && build.fov < 70, `a build narrows the lens while it speeds up (${build.fov.toFixed(1)})`);
});

await ok('the_land_has_no_hole_at_the_top_camera_speed_on_the_weakest_step', async () => {
  const T = await import(new URL('vendor/three.webgpu.js', THEME));
  const S = await import(new URL('vendor/three.tsl.js', THEME));
  const land = await load('layers/land.js');
  const sky = await load('layers/sky.js');
  const { CACHE, createLandCache, levelTexel, moveLimit } = await load('layers/land-cache.js');
  // the levels serve from about 0, 30, 60, 120 and 240 units out: a hole is a stretch of the flight line a level should serve that
  // its shown square does not cover (the shading then falls to a coarser level there)
  const SERVE = [[0, 30], [30, 60], [60, 120], [120, 240]];
  // (the budget's steps: rings 1, 0.75, 0.55 and 0.4, a speed ceiling of `speedCap(rings)` at each, frame rates from 20 to 60)
  const cases = [
    ['weakest step, ceiling 2.6', 0.4, 5 + 11, 30], ['weakest step at 20 a second', 0.4, 5 + 11, 20],
    ['rings 0.55, ceiling 2.9', 0.55, 5 + 11, 30], ['rings 0.55 at 20 a second', 0.55, 5 + 11, 20],
    ['full step, ceiling 3.8', 1, 5 + 11, 30], ['full step at 20 a second', 1, 5 + 11, 20], ['full step at 60 a second', 1, 5 + 11, 60],
  ];
  for (const [seed, [label, rings, perSec, fps]] of [7, 3, 12].flatMap((sd) => cases.map((c) => [sd, c]))) {
    const terrain = createTerrain(seed);
    // the ceiling the rig holds: the budget's, and the move a frame the cache keeps up with at this frame rate
    const cap = Math.min(motion.speedCap(rings), (moveLimit(rings) * fps) / perSec);
    const renderer = {
      autoClear: true, backend: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {},
    };
    const ctx = { T, S, gpu: { renderer }, caps: { tier: 'webgpu', floatTargets: true }, lib: { uniformBlock: () => ({}) }, u: {} };
    const cache = createLandCache(ctx, land.terrainNodes(ctx), sky.shading(ctx));
    const speed = perSec * cap;
    let holes = 0;
    let frames = 0;
    // the flight speeds up as the rig's does (its speed eases to the target at 0.6 a second)
    let z = -100;
    for (let f = 0; f < 30 * fps; f++) {
      z -= (speed * (1 - Math.exp((-0.6 * f) / fps))) / fps;
      const x = terrain.riverX(z);
      cache.update({ cam: { x, y: 9, z, lookX: terrain.riverX(z - 34), lookY: 4, lookZ: z - 34 }, budget: { rings } }, terrain);
      if (f < 2 * fps) continue; // the first draw is the seek's
      frames++;
      for (let k = 0; k < SERVE.length; k++) {
        const L = cache.levels[k];
        const r = L.shown;
        const [from, to] = SERVE[k];
        const tau = CACHE.tile * levelTexel(k);
        // the shown square's z extent, and the flight line's stretch the level serves (the camera looks down -z)
        if (!r || !(r.z0 * tau <= z - to && r.z1 * tau >= z - from)) holes++;
      }
    }
    assert.equal(holes, 0, `seed ${seed} ${label}: no hole in ${frames} frames (${holes})`);
    // nor a stall: a level whose square the flight outran is drawn at once, a frame's spike (the seek's draw is the only one)
    assert.equal(cache.stats().sync, CACHE.levels, `seed ${seed} ${label}: no level drawn at once after the first (${cache.stats().sync})`);
  }
  // the rig holds that ceiling by itself: at any frame rate its speed moves the camera no more than the cache draws for in a frame
  for (const [fps, fly] of [20, 30, 60].flatMap((x) => ['now', 'fast', 'faster'].map((w) => [x, w]))) {
    for (const rings of [0.4, 0.55, 1]) {
      const rig = createRig({ seed: 4, force: { shot: 'race', fly } });
      let worst = 0;
      for (let i = 0; i < fps * 30; i++) {
        rig.step(1 / fps, {
          motion: 'full', aspect: 1.6, features: { loud: 1 }, director: { section: 'drop', sections: 2, bpm: 175 }, budget: { rings },
          events: i % Math.round(fps / 2.9) === 0 ? [{ type: 'beat', beat: i, bpm: 175 }] : [],
        });
        if (i > fps * 20) worst = Math.max(worst, (rig.flightV() * (1 / fps)));
      }
      // (the gaits' flight counts on the tiles a longer frame may draw, the plain factor on a 60th of a second's)
      const most = fly === 'now' ? moveLimit(rings) : moveLimit(rings, 1 / fps);
      assert.ok(worst <= most * 1.05, `${fly} ${fps} fps, rings ${rings}: the camera moves ${worst.toFixed(2)} a frame, at most ${most.toFixed(2)}`);
    }
  }
  // the law: a plain pace draws the few, speed draws more to the most, the weak step fewer, the windows reach further ahead
  {
    const { FILL_PER_FRAME, FILL_MAX, FILL_WEAK, fillOf, aheadOf } = await load('layers/land-cache.js');
    assert.equal(fillOf(0.5), FILL_PER_FRAME);
    assert.equal(fillOf(3), FILL_MAX);
    assert.ok(fillOf(2, 0.4) === FILL_WEAK && fillOf(2, 0.4) < fillOf(2, 1), 'the weak step draws fewer');
    assert.ok(aheadOf(0.5) === CACHE.ahead && aheadOf(2.5) > CACHE.ahead, 'further ahead at speed');
  }
});

// ---------------------------------------------------------------- the music's own say (heard, level 0, the floor, the calm passages)

/** A beat clock for a scenario: `step({ beats, peak, kick, mute, pause, loud, sec })` is one 1/30 s step with a beat event when its time
 * comes (the beat numbers count up from 0; `beats: false` stops them and the clock restarts at the next step that has them), a `section`
 * event when `sec` changes. `beat` is the count of beats emitted. */
function stage(seed, {
  bpm = 175, motionLevel = 'full', vj = null, sec = 'build', force = { shot: 'aerial' },
} = {}) {
  // (a shot held by the word makes no phrase snap of its own: the cuts the scenario counts are the armed ones)
  const rig = createRig({ seed, force });
  const scenes = createScenes({ seed });
  const every = 60 / bpm;
  let t = 0;
  let next = 0;
  let beat = 0;
  let phase = 0;
  let sections = 1;
  let section = sec;
  return {
    rig,
    get beat() { return beat; },
    step({
      beats = true, peak = false, kick = false, mute = false, pause = false, loud = 0.9, sec: to = section,
    } = {}) {
      t += DT;
      const events = [];
      phase += (DT * bpm) / 60;
      if (!beats) next = t;
      else if (t >= next) {
        phase += (Math.round(phase) - phase) * 0.35;
        events.push({ type: 'beat', beat: ++beat, bpm });
        next += every;
      }
      if (peak) events.push({ type: 'peak' });
      if (kick) events.push({ type: 'kick', amp: 1 });
      if (to !== section) {
        section = to;
        sections++;
        events.push({ type: 'section', section: to, flash: to === 'drop' });
      }
      scenes.step(DT, events, phase, {
        active: !mute && !pause && loud > 0.2, section, pending: null, leadBars: 0,
      });
      rig.step(DT, {
        motion: motionLevel, aspect: 1.6, features: { loud }, director: { section, sections, bpm, beat: phase }, cues: { mute, pause }, events, vj, scenes,
      });
      return events;
    },
    /** Steady beats until `n` of them have been emitted. */
    warm(n, o = {}) { while (beat < n) this.step(o); },
  };
}

/** The hard cuts a scenario lands after its trigger: `kind` 'peak' (a big hit on the second beat of a bar, 3 beats before the next downbeat, away from a phrase boundary)
 * or 'section' (a build turns to a drop mid-bar), `mode` what the music does from then on: 'play' (it goes on), 'mute', 'pause', 'silent' (beats
 * go on under a low loudness), 'stop' (no more beats for 6 s), 'late' (no beats for 2.5 s, then they come back: the downbeat that
 * follows is past the armed cut's second and a half). Null where a cut was too near for the gate to be open (the seed is no test). */
function afterTrigger(seed, kind, mode) {
  const st = stage(seed);
  st.warm(70);
  const last = st.rig.cuts().at(-1) ?? -1e9;
  if (72 - last < 16) return null;
  const before = st.rig.cuts().length;
  const at = { ...(mode === 'mute' ? { mute: true } : mode === 'pause' ? { pause: true } : mode === 'silent' ? { loud: 0.05 } : {}) };
  st.step({ ...at, peak: kind === 'peak', sec: kind === 'section' ? 'drop' : 'build' });
  const secs = mode === 'late' ? 2.5 : mode === 'stop' ? 6 : 0;
  for (let i = 0; i < Math.round(secs / DT); i++) st.step({ ...at, beats: false, sec: kind === 'section' ? 'drop' : 'build' });
  for (let i = 0; i < 30 * 3; i++) st.step({ ...at, sec: kind === 'section' ? 'drop' : 'build' });
  return st.rig.cuts().slice(before);
}

await ok('no_cut_lands_while_muted_paused_silent_or_stopped_and_one_armed_on_time_does', async () => {
  // red on the base for the right reason: the arm lapsed on the scene's slowed clock and the landings ignored the mute (a landing
  // with no downbeat, or an arm that never lapses, are the mutants these modes catch: see the report)
  for (const kind of ['peak', 'section']) {
    const lands = {};
    let used = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const play = afterTrigger(seed, kind, 'play');
      if (play === null || play.length === 0) continue;
      used++;
      for (const b of play) assert.equal(b % 4, 0, `${kind} seed ${seed}: it lands on a downbeat (beat ${b})`);
      for (const mode of ['mute', 'pause', 'silent', 'stop', 'late']) {
        // (a hit with no downbeat to land on is `stop` and `late`'s; a section's mid-bar landing is owed the same way)
        const got = afterTrigger(seed, kind, mode);
        lands[mode] = (lands[mode] ?? 0) + got.length;
        assert.equal(got.length, 0, `${kind} seed ${seed} ${mode}: no cut (${got})`);
      }
    }
    assert.ok(used >= 5, `${kind}: ${used} seeds where the gate is open and the cut lands when the music plays on`);
  }
});

await ok('a_kick_punches_the_lens_only_while_the_music_is_heard_and_a_pause_keeps_a_build_from_narrowing_it', async () => {
  const rise = (o, kicked = true) => {
    const st = stage(2, { sec: 'drop' });
    st.warm(20);
    let lo = 999;
    let hi = 0;
    for (let i = 0; i < 12; i++) st.step({ ...o });
    const base = st.rig.cam.fov;
    for (let i = 0; i < 12; i++) {
      st.step({ ...o, kick: kicked && i === 0, beats: false });
      hi = Math.max(hi, st.rig.cam.fov);
      lo = Math.min(lo, st.rig.cam.fov);
    }
    return hi - base;
  };
  // (the kick's own share: the same steps with no kick are taken off)
  const punched = (o) => rise(o) - rise(o, false);
  assert.ok(punched({}) > 1.5, `a kick punches while it plays (${punched({}).toFixed(2)})`);
  for (const o of [{ mute: true }, { pause: true }, { loud: 0.05 }]) assert.ok(punched(o) < 0.1, `no punch under ${JSON.stringify(o)} (${punched(o).toFixed(2)})`);
  // a build's dolly zoom (its share, 0 to 1): 12 s into a build it is most of the way; a pause (the scene's time at 12 %) and a mute
  // (none) hold it where it is, and silence lets it go
  const dollyOf = (o) => {
    const st = stage(4, { sec: 'intro' });
    st.warm(8);
    for (let i = 0; i < 30; i++) st.step({ loud: 0.6 });
    for (let i = 0; i < 30 * 12; i++) st.step({ loud: 0.6, sec: 'build', ...o });
    return st.rig.pace().dolly;
  };
  const playing = dollyOf({});
  const paused = dollyOf({ pause: true });
  const muted = dollyOf({ mute: true });
  const silent = dollyOf({ loud: 0.05 });
  assert.ok(playing > 0.6, `a build's dolly builds while it plays (${playing.toFixed(2)})`);
  assert.ok(paused < 0.25 && muted < 0.1 && silent < 0.05, `paused ${paused.toFixed(2)}, muted ${muted.toFixed(2)}, silent ${silent.toFixed(2)}: no dolly`);
});

await ok('events_that_stop_after_a_big_hit_that_found_the_gate_open_lapse_its_cut_and_one_with_its_downbeat_lands', async () => {
  // gate open at the peak (the last cut 4 bars and more behind), then: a downbeat 3 beats on lands it, no beats never, and beats that
  // come back after the arm's second and a half never (the mutants "lands without a downbeat" and "the arm never lapses" go red here)
  let lands = 0;
  let used = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const play = afterTrigger(seed, 'peak', 'play');
    if (play === null) continue;
    used++;
    lands += play.length > 0 ? 1 : 0;
    assert.equal(afterTrigger(seed, 'peak', 'stop').length, 0, `seed ${seed}: no downbeat, no cut`);
    assert.equal(afterTrigger(seed, 'peak', 'late').length, 0, `seed ${seed}: an arm that lapsed lands nothing`);
  }
  assert.ok(used >= 8 && lands >= 4, `the gate is open for ${used} seeds and the hit's cut lands for ${lands} when the music plays on`);
});

await ok('reduced_motion_has_no_punch_dolly_or_cut_at_a_kept_full_or_a_kept_calm', async () => {
  const { createV } = await load('vj/state.js');
  const level0 = () => Object.assign(createV(), { level: 0 });
  const lensOf = (level, vj, secs) => {
    const rig = createRig({ seed: 2, force: { shot: 'skim', part: 'build' } });
    for (let i = 0; i < 30 * secs; i++) {
      rig.step(DT, {
        motion: level, aspect: 1.6, features: { loud: 0.6 }, vj, events: i % 9 === 0 ? [{ type: 'beat', beat: i / 9, bpm: 200 }] : [],
      });
    }
    return rig.pace().dolly;
  };
  for (const level of ['full', 'calm']) {
    let whip = 0;
    const cuts = [];
    for (let seed = 1; seed <= 8; seed++) {
      const rig = music(seed, {
        bpm: 175, bars: 32, motionLevel: level, vj: level0(), section: (i) => (Math.floor(i / 300) % 2 ? 'drop' : 'build'), loud: 0.9,
        each: (i, r) => { whip = Math.max(whip, Math.abs(r.u.whip)); },
      });
      cuts.push(rig.cuts().length);
    }
    assert.deepEqual(cuts.filter((c) => c > 0), [], `${level}, level 0: no cut`);
    assert.equal(whip, 0, `${level}, level 0: no whip`);
    // the punch: the same steady run with and without a kick
    const kicked = (kick) => {
      const rig = createRig({ seed: 2, force: { shot: 'plain' } });
      let rise = 0;
      let before = 0;
      for (let i = 0; i < 60; i++) {
        rig.step(DT, {
          motion: level, aspect: 1.6, features: { loud: 0.7 }, director: { section: 'build', sections: 1 }, vj: level0(),
          events: i === 40 && kick ? [{ type: 'kick', amp: 1 }] : [],
        });
        if (i === 39) before = rig.cam.fov;
        if (i > 40) rise = Math.max(rise, rig.cam.fov - before);
      }
      return rise;
    };
    assert.ok(kicked(true) < 0.05, `${level}, level 0: no punch (${kicked(true)})`);
    // the dolly: a build's share of it after 12 s
    assert.equal(lensOf(level, level0(), 12), 0, `${level}, level 0: a build has no dolly zoom`);
  }
  // the control: the same music at a kept Full does the three
  const full = music(3, { bpm: 175, bars: 32, section: (i) => (Math.floor(i / 300) % 2 ? 'drop' : 'build'), loud: 0.9 });
  const fullTotal = [1, 2, 3, 4, 5, 6, 7, 8].reduce((a, seed) => a + music(seed, { bpm: 175, bars: 32, section: (i) => (Math.floor(i / 300) % 2 ? 'drop' : 'build'), loud: 0.9 }).cuts().length, 0);
  assert.ok(fullTotal >= 4 && full, `the control cuts at a kept Full (${fullTotal})`);
  const dollyFull = lensOf('full', null, 12);
  assert.ok(dollyFull > 0.6, `the control dollies at a kept Full (${dollyFull.toFixed(2)})`);
});

await ok('the_speed_floor_holds_under_a_live_races_cruise_and_a_break_glides_whatever_the_seeded_shot', async () => {
  const { SPEED_MIN, CALM_SHOT_V } = motion;
  // a live race cruises at 70 % of its speed; the floor is the last word (a build, where nothing lifts the base)
  let worst = 9;
  for (let seed = 1; seed <= 60; seed++) {
    const rig = createRig({ seed, force: { shot: 'race', fly: 'now' } });
    const V = liveV({ part: 'build', tension: 0 });
    for (let i = 0; i < 30 * 12; i++) {
      rig.step(DT, { motion: 'full', aspect: 1.6, features: { loud: 0.4 }, director: { section: 'build', sections: 1 }, events: [], vj: V });
      if (i > 30) worst = Math.min(worst, rig.pace().base);
    }
  }
  assert.ok(worst >= SPEED_MIN - 1e-9, `no live race goes under the floor (${worst.toFixed(3)})`);
  // the calm passages at 128 bpm on a quiet loudness: the break holds about its 0.9 and the intro glides, over 30 seeds
  for (const [part, top, lo] of [['break', 1, 0.8], ['intro', 1.4, 0.8]]) {
    let max = 0;
    let min = 9;
    for (let seed = 1; seed <= 30; seed++) {
      music(seed, {
        bpm: 128, bars: 40, section: () => part, loud: 0.22, peaks: false, kicks: false, force: { fly: 'now' },
        each: (i, r) => { if (i > 60) { max = Math.max(max, r.pace().speed); min = Math.min(min, r.pace().speed); } },
      });
    }
    assert.ok(max <= top && min >= lo - 1e-9, `a ${part} flies ${min.toFixed(2)}..${max.toFixed(2)} (at most ${top}, the shot's own held to ${CALM_SHOT_V[part]})`);
  }
});

await ok('a_kick_on_a_wide_drop_lens_is_scaled_down_never_cut_off_flat_at_the_lens_range', async () => {
  const { LENS_RANGE } = motion;
  let widest = 0;
  let rise = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const rig = createRig({ seed });
    let settled = 0;
    for (let i = 0; i < 30 * 14; i++) {
      const kick = i >= 30 * 10 && i % 8 === 0;
      rig.step(DT, {
        motion: 'full', aspect: 1.6, features: { loud: 0.7 }, director: { section: 'drop', sections: 2, bpm: 128 },
        events: i % 15 === 0 ? [{ type: 'beat', beat: i / 15, bpm: 128 }, ...(kick ? [{ type: 'kick', amp: 1 }] : [])] : kick ? [{ type: 'kick', amp: 1 }] : [],
      });
      if (i === 30 * 10 - 1) settled = rig.cam.fov;
      if (i >= 30 * 10) {
        assert.ok(rig.cam.fov < LENS_RANGE[1] - 1e-6, `seed ${seed} step ${i}: the lens never meets the range's top (${rig.cam.fov.toFixed(3)})`);
        if (settled > 90) rise = Math.max(rise, rig.cam.fov - settled);
      }
    }
    widest = Math.max(widest, settled);
  }
  assert.ok(widest > 90 && rise > 1, `a wide drop lens (${widest.toFixed(1)}) still shows a punch (${rise.toFixed(2)} degrees)`);
});

await ok('a_section_that_enters_mid_bar_lands_its_cut_on_the_next_downbeat', async () => {
  // sections at beats 38, 70 and 102 (a second 4 bars of each, mid-bar), 128 bpm, 30 seeds: every cut is on a downbeat
  let total = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const rig = music(seed, {
      bpm: 128, bars: 30, loud: 0.8, peaks: false, kicks: false,
      section: (i, beat) => (beat < 39 ? 'build' : beat < 71 ? 'drop' : beat < 103 ? 'build' : 'drop'),
    });
    total += rig.cuts().length;
    for (const b of rig.cuts()) assert.equal(b % 4, 0, `seed ${seed}: a cut on beat ${b} is off the downbeat`);
  }
  assert.ok(total >= 20, `the fixture cuts (${total})`);
});

/** Where the camera is off the flight's own place, and how far its picture is tilted. */
const placeOf = (cam) => [cam.x, cam.y - cam.anchorY, cam.z - cam.anchorZ];
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

await ok('a_shot_change_on_the_beat_takes_the_camera_to_its_new_place_softly_and_gets_there', async () => {
  // the camera flies beside the line or round the centre piece, and a phrase later the next shot has it: it goes over
  // in a second or two and is not thrown
  let far = 0;
  let worst = 0;
  let tilted = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const seen = [];
    const landed = [];
    let cuts = 0;
    music(seed, {
      bpm: 128, bars: 40, loud: 0.7, peaks: false, kicks: false, section: () => 'groove',
      each: (i, r) => {
        seen.push([placeOf(r.cam), r.cam.roll]);
        if (r.cuts().length > cuts) landed.push(i);
        cuts = r.cuts().length;
      },
    });
    for (const i of landed) {
      if (i + 90 >= seen.length) continue;
      const way = apart(seen[i - 1][0], seen[i + 75][0]);
      for (let k = i; k < i + 75; k++) {
        const step = apart(seen[k][0], seen[k - 1][0]);
        worst = Math.max(worst, step);
        tilted = Math.max(tilted, (Math.abs(seen[k][1] - seen[k - 1][1]) * 180) / Math.PI);
        const when = `${((k - i) / 30).toFixed(1)} s after a shot change`;
        assert.ok(step <= 1.1, `seed ${seed}: ${(step * 30).toFixed(0)} units a second, ${when}`);
      }
      if (way < 8) continue;
      far++;
      // (it sets out at once: where a turning shot goes itself, half of the way there is the longest)
      const soon = apart(seen[i - 1][0], seen[i + 45][0]);
      assert.ok(soon > 0.5 * way, `seed ${seed}: over half of the way in a second and a half`);
    }
  }
  if (process.env.VG_NUMBERS) {
    console.log(`${far} ways of 8 units and more, fastest ${(worst * 30).toFixed(0)} units a second,`,
      `tilt ${(tilted * 30).toFixed(0)} degrees a second`);
  }
  assert.ok(far >= 20, `the fixture has long ways (${far})`);
  assert.ok(tilted < 3, `the picture is not thrown over either (${(tilted * 30).toFixed(0)} degrees a second)`);
});

await ok('an_accent_in_a_tunnel_takes_the_camera_to_a_wall_and_back_softly_and_never_throws_it', async () => {
  const rooms = { tunnel: { a: 34, b: 22, below: 0.55, holdX: 17 }, room: { a: 11, b: 6.2, below: 0.2, holdX: 5.5 } };
  for (const [name, tube] of Object.entries(rooms)) {
    const terrain = { riverX: () => 0, height: () => -30, tube };
    const still = { motion: 'full', features: { loud: 0.5, flux: 0.2 }, aspect: 1.6, terrain };
    /** The camera's places over `secs` seconds, a peak where `peak(beat)` says so. */
    const flown = (seed, secs, peak) => {
      const rig = createRig({ seed, force: { shot: 'skim' } });
      const out = [];
      let beat = 0;
      for (let i = 0; i < secs * 60; i++) {
        const events = [];
        if (i % 28 === 0) {
          events.push({ type: 'beat', beat, bpm: 128 });
          if (peak(beat)) events.push({ type: 'peak' });
          beat++;
        }
        const director = { section: 'groove', sections: 1, bpm: 128, beat };
        rig.step(1 / 60, { ...still, director, events });
        out.push([rig.cam.x, rig.cam.y]);
      }
      return out;
    };
    for (let seed = 1; seed <= 12; seed++) {
      const plain = flown(seed, 30, () => false);
      const every = flown(seed, 30, (b) => b > 8);
      const one = flown(seed, 30, (b) => b === 32);
      const at = 32 * 28;
      const from = (l, i) => Math.hypot((l[i][0] - plain[i][0]) / tube.a, (l[i][1] - plain[i][1]) / tube.b);
      for (let i = 300; i < every.length; i++) {
        const step = Math.hypot(every[i][0] - every[i - 1][0], every[i][1] - every[i - 1][1]);
        const said = `${step.toFixed(2)} units in a sixtieth of a second, at ${(i / 60).toFixed(1)} s`;
        assert.ok(step <= 0.012 * tube.a, `${name}, seed ${seed}: ${said}`);
      }
      // (an accent is seen: a good part of the way to the walls and back again within a few seconds)
      const most = Math.max(...one.slice(at, at + 240).map((_, k) => from(one, at + k)));
      assert.ok(most > 0.1, `${name}, seed ${seed}: an accent takes the camera ${most.toFixed(3)} of the room out`);
      const left = from(one, at + 240);
      assert.ok(left < 0.02, `${name}, seed ${seed}: and home in four seconds (${left.toFixed(3)})`);
    }
  }
});

console.log(`${n} cases`);
