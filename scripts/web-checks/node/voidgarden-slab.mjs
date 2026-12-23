/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the VU slab (themes/voidgarden/layers/centre/slab-plan.js and monolith.js): the seeded picks (every form
// and both kinds of body, the same pick for the same seed, the debug words), the enter, morph and leave on the 8-bar grid
// from the bar starts only, the drop's burst and its settling, silence, Calm and Still (no burst, no glint), and the colours
// read from the palette's roles. Real three nodes, no GPU. Run: node voidgarden-slab.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const plan = await load('layers/centre/slab-plan.js');
const lens = await load('layers/lens.js');
const host = await load('layers/centre-host.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createDirector } = await load('director.js');
const { debugOf } = await load('debug.js');
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');

const REAL = { ...host.FACTORIES };
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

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
    layers, rig, get kind() { return kind; },
    feed(over = {}) {
      const dt = over.dt ?? 1 / 30;
      t += dt;
      rig.step(dt, {
        motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
      });
      layers.update({
        t, dt, cam: rig.cam, u: { ...rig.u, light: over.light ?? light, bass: over.bass ?? 0 }, budget: { q: 1, wfx }, palette: null, seed,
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

await ok('over_200_seeds_every_form_and_both_bodies_appear_and_a_seed_picks_the_same_twice', () => {
  const forms = new Set();
  const bodies = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const a = plan.appearanceOf(seed, 0, 0);
    assert.deepEqual(a, plan.appearanceOf(seed, 0, 0), 'the same seed, the same pick');
    for (const f of a.forms) assert.ok(plan.FORMS.includes(f));
    forms.add(a.form);
    bodies.add(a.body);
    assert.ok(a.size >= 1.9 && a.size <= 23, `size ${a.size}`);
  }
  assert.deepEqual([...forms].sort(), [...plan.FORMS].sort(), 'every form');
  assert.deepEqual([...bodies].sort(), [...plan.BODIES].sort(), 'every body, glass of three kinds and none');
  const sizes = Array.from({ length: 200 }, (_, i) => plan.appearanceOf(i + 1, 0, 0).size);
  assert.ok(Math.min(...sizes) < 3.5 && Math.max(...sizes) > 14, 'from a person to a monolith');
  // a ring is round the path, never beside it
  for (let seed = 1; seed <= 200; seed++) {
    const a = plan.appearanceOf(seed, 0, 0);
    if (a.forms.includes('ring')) assert.equal(a.side, 0);
    else assert.ok(Math.abs(a.side) >= 0.28, 'off the flight line');
  }
  // the sections and appearances differ
  assert.ok(new Set(Array.from({ length: 30 }, (_, i) => plan.appearanceOf(8, i, 0).form + plan.appearanceOf(8, 0, i).form)).size > 3);
});

await ok('the_debug_words_hold_a_form_or_a_body', () => {
  const asked = debugOf('?vg-debug=centre:monolith,slab:ring,slabbody:none');
  assert.deepEqual(asked.slab, { form: 'ring', body: 'none' });
  assert.equal(asked.unknown.length, 0);
  assert.equal(debugOf('?vg-debug=slab:nonsense').unknown.length, 1);
  for (let seed = 1; seed <= 40; seed++) {
    const a = plan.appearanceOf(seed, 0, 0, { form: 'strip', body: 'clear' });
    assert.ok(a.forms.every((f) => f === 'strip') && a.body === 'clear');
  }
});

await ok('enter_morph_and_leave_land_on_the_8_bar_grid_and_only_on_bar_starts', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const st = plan.createSlab(seed, 0);
    assert.equal(st.target, 1);
    let entered = 0;
    let left = 0;
    // the section's entry is grid bar 0 (the first bar start); a change lands only on a later grid bar
    for (let b = 0; b < 400; b++) {
      const code = plan.slabBar(st);
      if (code !== plan.NONE) assert.ok(b >= plan.GRID && b % plan.GRID === 0, `seed ${seed}: code ${code} on bar ${b}`);
      if (code === plan.LEAVE) { left++; assert.equal(st.target, 0); }
      if (code === plan.ENTER) { entered++; assert.equal(st.target, 1); }
    }
    assert.ok(left >= 3 && entered >= 3, `seed ${seed}: it comes and goes (${entered}, ${left})`);
  }
  // morphs happen for some seed, between two different forms, on the grid
  let morphs = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const st = plan.createSlab(seed, 0);
    for (let b = 0; b < 200; b++) if (plan.slabBar(st) === plan.MORPH) { morphs++; assert.notEqual(st.from, st.to); }
  }
  assert.ok(morphs > 20, `morphs ${morphs}`);
  // with no bar start nothing leaves or morphs, whatever the time
  const st = plan.createSlab(7, 0);
  for (let i = 0; i < 20000; i++) plan.slabStep(st, 1 / 30);
  assert.equal(st.target, 1);
  assert.equal(st.amt, 1);
  assert.equal(st.morph, 1);
  assert.equal(st.gridBar, -1);
});

await ok('the_grid_is_the_lens_grid_counted_from_the_sections_entry_and_starts_again_with_each_section', () => {
  assert.equal(plan.GRID, lens.GRID_BARS);
  const st = plan.createSlab(11, 0);
  // 5 bars into the section a new one begins: the next change is 8 bars after ITS entry, not after the first one's
  for (let b = 0; b < 5; b++) plan.slabBar(st);
  plan.slabSection(st);
  assert.equal(st.gridBar, -1);
  const codes = [];
  for (let b = 0; b < 2 * plan.GRID + 1; b++) codes.push(plan.slabBar(st));
  // bar 0 is the entry (on the grid, so a run in progress takes its next step there), then nothing until bar 8
  assert.ok(codes.slice(1, plan.GRID).every((c) => c === plan.NONE), 'nothing between the grid bars');
  assert.equal(st.gridBar, 2 * plan.GRID);
  // a first appearance entered at the section's entry does not count that bar as a step
  const fresh = plan.createSlab(11, 0);
  assert.equal(plan.slabBar(fresh), plan.NONE);
  assert.equal(fresh.stepsLeft, 0);
  assert.equal(fresh.young, false);
});

await ok('the_kind_enters_from_nothing_leaves_on_the_grid_and_never_early_with_no_beat_events', () => {
  try {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    s.feed({ dt: 0 });
    let p = probeOf(s);
    // a live first frame starts from nothing
    const live = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    live.feed({ dt: 1 / 30, live: LIVE });
    assert.ok(probeOf(live).U.amt.value < 0.1, 'a live entry rises, never pops');
    for (let i = 0; i < 120; i++) live.feed({ live: LIVE });
    assert.equal(probeOf(live).U.amt.value, 1);
    // 2000 frames with no events: nothing leaves
    for (let i = 0; i < 2000; i++) live.feed({ live: LIVE });
    assert.equal(probeOf(live).U.amt.value, 1, 'no beat events: nothing leaves early');
    // bars: the entry's bar is grid bar 0; it leaves at the end of its run (steps whole grids on) and the envelope falls
    const steps = probeOf(live).state.plan.steps;
    for (let b = 1; b <= steps * plan.GRID; b++) live.feed({ live: LIVE, events: [bar(b)] });
    assert.equal(probeOf(live).state.phase, 'run');
    live.feed({ live: LIVE, events: [bar(steps * plan.GRID + 1)] });
    p = probeOf(live);
    assert.equal(p.state.phase, 'rest');
    for (let i = 0; i < 40; i++) live.feed();
    assert.ok(p.U.amt.value < 0.7 && p.U.amt.value > 0, 'it fades out over the next bar');
    for (let i = 0; i < 120; i++) live.feed();
    assert.equal(p.U.amt.value, 0);
    // a beat that is not a bar start changes nothing
    const before = p.state.gridBar;
    live.feed({ events: [{ type: 'beat', beat: 5, bpm: 120 }] });
    assert.equal(p.state.gridBar, before);
  } finally { done(); }
});

await ok('a_drop_bursts_the_bars_into_particles_that_settle_back_within_two_bars', () => {
  try {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    s.feed({ dt: 0 });
    for (let i = 0; i < 100; i++) s.feed();
    const p = probeOf(s);
    assert.equal(p.burst.on, false);
    assert.equal(p.specks.count, 0);
    s.feed({ events: [{ type: 'section', section: 'drop', flash: true }] });
    assert.equal(p.burst.on, true);
    assert.equal(p.specks.count, plan.PARTICLES);
    let peak = 0;
    let seconds = 0;
    while (p.burst.on && seconds < 10) { s.feed(); seconds += 1 / 30; peak = Math.max(peak, p.U.burst.value); }
    assert.ok(peak > 0.9, `the bars burst (${peak})`);
    // two bars at 120 bpm
    assert.ok(seconds <= (plan.SETTLE_BARS * 240) / 120 + 0.1, `it settled in ${seconds} s`);
    assert.equal(p.U.burst.value, 0, 'the bars are whole again');
    assert.equal(p.specks.count, 0, 'no particle is left');
    // another drop in the middle of one does not restart it
    s.feed({ events: [{ type: 'section', section: 'drop' }] });
    const t0 = p.burst.t;
    s.feed({ events: [{ type: 'section', section: 'drop' }] });
    assert.ok(p.burst.t > t0);
    // another section is no drop
    const q = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    q.feed({ dt: 0 });
    q.feed({ events: [{ type: 'section', section: 'build' }] });
    assert.equal(probeOf(q).burst.on, false);
  } finally { done(); }
});

await ok('silence_calm_and_still_give_no_burst_and_no_glint', () => {
  try {
    // silence: no events, no burst, no glint, the bars at their floor
    const silent = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    silent.feed({ dt: 0 });
    for (let i = 0; i < 300; i++) silent.feed();
    const sp = probeOf(silent);
    assert.equal(sp.pub.bursts, 0);
    assert.equal(sp.pub.glints, 0);
    assert.equal(sp.U.glint.value, 0);
    // music: a hat flashes glints
    const live = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    live.feed({ dt: 0 });
    for (let i = 0; i < 20; i++) live.feed();
    live.feed({ events: [{ type: 'hat', amp: 1 }] });
    const lp = probeOf(live);
    assert.ok(lp.U.glint.value > 0.5 && lp.pub.glints === 1, 'a hat glints');
    for (let i = 0; i < 60; i++) live.feed();
    assert.equal(lp.U.glint.value, 0, 'and the glint dies away');
    // calm, still and reduced motion are `light` under 1: no burst, no glint, no lean
    for (const light of [0.5, 0]) {
      const c = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' }, light });
      c.feed({ dt: 0 });
      for (let i = 0; i < 20; i++) c.feed({ light, events: [{ type: 'hat', amp: 1 }, { type: 'section', section: 'drop' }], bass: 1 });
      const cp = probeOf(c);
      assert.equal(cp.burst.on, false, `light ${light}: no burst`);
      assert.equal(cp.pub.bursts, 0);
      assert.equal(cp.pub.glints, 0, `light ${light}: no glint`);
      assert.ok(Math.abs(cp.slabs[0].rotation.x) < 1e-12, `light ${light}: no lean`);
    }
    // the bass leans the form back at full motion
    const b = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    b.feed({ dt: 0 });
    for (let i = 0; i < 60; i++) b.feed({ bass: 1 });
    assert.ok(probeOf(b).slabs[0].rotation.x < -0.05, 'a lean with bass');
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
    for (let i = 0; i < 3; i++) s.feed({ live: { bins } });
    const risen = p.levels[10];
    assert.ok(risen > rest + 0.3, `rise ${rest} -> ${risen}`);
    const quiet = new Float32Array(64);
    s.feed({ live: { bins: quiet } });
    assert.ok(p.levels[10] > risen - 0.2, 'one frame later it has barely fallen');
    for (let i = 0; i < 90; i++) s.feed({ live: { bins: quiet } });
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

await ok('the_forms_lay_out_finite_bars_and_a_morph_blends_two_forms', () => {
  const out = { x: 0, y: 0, z: 0 };
  for (const f of plan.FORMS) {
    for (let i = 0; i <= 20; i++) {
      for (const v of [0, 0.5, 1]) {
        plan.placeOn(f, i / 20, v, out);
        assert.ok(Number.isFinite(out.x + out.y + out.z), f);
      }
    }
  }
  plan.placeOn('pane', 0.5, 1, out);
  assert.equal(out.y, 1);
  const s = kindOf({ seed: 9, ask: { form: 'ring', body: 'none' } });
  try {
    s.feed({ dt: 0 });
    const p = probeOf(s);
    const pos = p.geometry.attributes.position.array;
    assert.ok(pos.every(Number.isFinite));
    assert.ok(Math.abs(p.slabs[0].rotation.x) < 1e-12);
    assert.equal(p.U.body.value, 0, 'no body');
    assert.equal(p.state.plan.side, 0);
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
    for (const form of ['pane', 'strip', 'ring', 'ground']) {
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
    assert.ok(rise.pane > 0.4 && rise.strip < 0.2 && rise.ring > 0.5, `centres follow the forms ${JSON.stringify(rise)}`);
    // through the rest the size is 0 (the halo, the lens ring and the crash read it), and the land light sinks under the ground
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    s.feed({ dt: 0 });
    const rec = s.layers.ctx.hero;
    const shown = rec.pos[1];
    assert.ok(rec.at.size > 1);
    const steps = probeOf(s).state.plan.steps;
    for (let b = 1; b <= steps * plan.GRID + 1; b++) s.feed({ live: LIVE, events: [bar(b)] });
    for (let i = 0; i < 200; i++) s.feed({ live: LIVE });
    assert.equal(probeOf(s).U.amt.value, 0);
    assert.equal(rec.at.size, 0, 'no size through the rest');
    assert.equal(rec.hs, 0);
    assert.ok(rec.pos[1] < shown - 10, 'the land light is under the ground');
    // and it grows back with the next appearance
    for (let b = 0; b < plan.GRID; b++) s.feed({ live: LIVE, events: [bar(steps * plan.GRID + 2 + b)] });
    for (let i = 0; i < 20; i++) s.feed({ live: LIVE });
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
    s.feed({ live: LIVE, events: [{ type: 'section', section: 'drop', flash: true }] });
    for (let i = 0; i < 6; i++) s.feed({ live: LIVE, bass: 1 });
    assert.equal(p.burst.on, true);
    const bins = new Float32Array(64).fill(1);
    for (let i = 0; i < 4; i++) s.feed({ live: { bins } });
    const burstT = p.burst.t;
    const envelope = p.U.amt.value;
    const high = p.levels[10];
    const lean = p.slabs[0].rotation.x;
    const y = p.slabs[0].position.y;
    const glints = p.pub.glints;
    for (let i = 0; i < 30; i++) {
      s.feed({
        dt: 0, live: { bins: new Float32Array(64) }, bass: 0, events: i === 3 ? [{ type: 'hat', amp: 1 }, bar(1)] : [],
      });
      assert.equal(p.U.amt.value, envelope, 'the entry holds (no pop)');
      assert.equal(p.burst.on, true, 'a burst running is not killed');
      assert.equal(p.burst.t, burstT, 'and holds');
      assert.ok(Math.abs(p.levels[10] - high) < 1e-12, 'the fall does not snap');
      assert.equal(p.slabs[0].rotation.x, lean, 'the lean holds');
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
    for (let b = 1; b <= steps * plan.GRID + 1; b++) g.feed({ live: LIVE, events: [bar(b)] });
    for (let i = 0; i < 200; i++) g.feed({ live: LIVE });
    assert.equal(q.state.phase, 'rest');
    assert.equal(q.copying, false, 'no copy through the rest');
    assert.equal(q.geometry.drawRange.count, 0, 'nothing is drawn through the rest');
    for (let b = 0; b < plan.GRID; b++) g.feed({ live: LIVE, events: [bar(steps * plan.GRID + 2 + b)] });
    g.feed({ live: LIVE });
    assert.equal(q.geometry.drawRange.count, Infinity, 'and it draws again with the next appearance');
    assert.equal(q.copying, true);
  } finally { done(); }
});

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
    assert.equal(probeOf(t).mirror.scale.y, 0);
  } finally { done(); }
});

await ok('the_places_never_step_and_a_rest_is_no_centre_for_every_reader_and_the_bullet_reads_above_the_ground', () => {
  try {
    const W = (f) => readFileSync(new URL(`${WEB}${f}`, import.meta.url), 'utf8');
    // a size of 0 is no centre for the lens ring, the flash's ring burst, the river's ripples and the grid's polar rings
    assert.ok(/at && cam && !\(at\.size <= 0\)\) \{ \/\/ 0\.46\.0 3\.6 hook/.test(W('layers/post.js')), 'the lens ring passes a size of 0 by');
    assert.ok(/at && cam && !\(at\.size <= 0\)\) \{ \/\/ 0\.46\.0 3\.6 hook/.test(W('layers/flash.js')), 'the flash keeps its start');
    assert.ok(/ctx\.hero\.at\.size <= 0\) \? ctx\.hero\.at : null; \/\/ 0\.46\.0 3\.6 hook/.test(W('layers/river.js')), 'the ripples have no centre');
    assert.ok(/st\.centreW/.test(W('worlds/grid.js')) && /0\.46\.0 3\.6 hook/.test(W('worlds/grid.js')), 'the grid eases between its two centres');
    // the bullet reads `at` like the crash: the foot is sunk under the ground while the slab rises
    const wire = W('scene-wire.js');
    assert.ok(/const at = lc\?\.hero\?\.at; \/\/ 0\.44\.0 5\.1 hook/.test(wire), 'the bullet and the crash read at');
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    s.feed({ live: LIVE });
    const rec = s.layers.ctx.hero;
    const fall = [];
    const steps = probeOf(s).state.plan.steps;
    for (let i = 0; i < 20; i++) s.feed({ live: LIVE });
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
