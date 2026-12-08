/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's camera moves (themes/voidgarden/motion.js, vj/timewarp.js, layers/whipblur.js,
// tsl/whipblur.js): the whip turns on a downbeat that carries a shot change and is a pass of its own; the roll hit starts the
// barrel from the hit and keeps the seeded barrel quiet; the race builds speed and opens the lens into a drop inside FOV_MAX;
// the rise climbs and comes back; the crash pushes onto the centre record's place and never nearer than its floor; Still and
// Calm hold. Run: node voidgarden-camera-moves.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme
// (the base, to see a case red).
import assert from 'node:assert/strict';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const motion = await load('motion.js');
const { createRig, FOV_MAX, WHIP_SHARE } = motion;
const { createTimewarp } = await load('vj/timewarp.js');
const { createV } = await load('vj/state.js');
const state = await load('vj/state.js');
const hits = await load('tsl/hits.js');
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));
const blurTsl = await load('tsl/whipblur.js');
const { blurLayer, LIVE_S } = await load('layers/whipblur.js');
const { createTerrain } = await load('layers/land.js');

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
    // a neutral V (vj:off) and reduced motion with Motion kept at Full (V.level 0) fly the path of no V at all
    for (const vj of [createV(), liveV({ level: 0 })]) {
      for (const force of [null, { shot: 'race' }]) {
        const a = [];
        const b = [];
        drive(seed, 120, { vj: null, force, each: (i, rig) => a.push(rig.cam.z, rig.cam.fov, rig.cam.roll) });
        drive(seed, 120, { vj, force, each: (i, rig) => { b.push(rig.cam.z, rig.cam.fov, rig.cam.roll); none(rig); } });
        assert.deepEqual(b, a, `seed ${seed}: the camera equals the one with no V`);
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
  // another shot: no race charge, and the build slows it as before
  const skim = flown(1, 'build', null, 'skim');
  assert.equal(skim.race, 0);
  assert.ok(skim.z < flown(0, 'build', null, 'skim').z, 'a build still slows the others');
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
  // the frame moments (V.moment, not hits): a blackout keeps only the beacons' light, an inverse flips it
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
    assert.ok(!/whipblur|blurOf|u\.whip/.test(readFileSync(new URL(f, THEME), 'utf8').replace(/\/\/ 0\.44\.0 5\.6 hook[^\n]*/g, '')), `${f} has no blur`);
  }
});

await ok('a_live_drop_never_whips_off_a_downbeat_the_seeded_drop_whip_is_left_out_and_the_word_still_cuts_one', async () => {
  let starts = 0;
  let drops = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let prevWhip = 0;
    drive(seed, 140, {
      vj: liveV(),
      director: (i) => ({ section: Math.floor(i / 150) % 2 ? 'drop' : 'build', sections: Math.floor(i / 150) + 1 }),
      each(i, rig, c) {
        if (i % 150 === 0 && Math.floor(i / 150) % 2) drops++;
        if (prevWhip === 0 && rig.u.whip !== 0) {
          starts++;
          assert.ok(c.down, `seed ${seed} step ${i}: a whip starts on a downbeat`);
        }
        prevWhip = rig.u.whip;
      },
    });
  }
  assert.ok(drops > 10);
  // the control: a neutral V keeps the seeded drop cuts (some are whips) and the forced word whips on the change
  let seeded = 0;
  for (let seed = 1; seed <= 40; seed++) {
    drive(seed, 40, {
      vj: createV(),
      director: (i) => ({ section: i < 150 ? 'build' : 'drop', sections: i < 150 ? 1 : 2 }),
      each: (i, rig) => { if (i >= 150 && i <= 152 && rig.u.whip !== 0) seeded++; },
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

console.log(`${n} cases`);
