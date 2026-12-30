/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light that stands in the drawn places (themes/voidgarden/proto/lights*.js) in plain node: where each idea has a part of the place to stand in, that what the forms
// draw there is whole and lies near the way, that what flashes flashes on the song's own hits, and how often and how evenly the chooser takes them.
//   node voidgarden-lights.mjs [table]      (`table`: prints the places against the ideas)
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const F = await import(`${VG}proto/lights-forms.js`);
const { LIT_PLACES, siteOf } = await import(`${VG}proto/lights-places.js`);
const { OPEN_PLACES } = await import(`${VG}proto/lights-open.js`);
const { LIGHTS, createPick } = await import(`${VG}proto/lights-pick.js`);
const { MEASURES } = await import(`${VG}proto/mood.js`);
const { music } = await import('./fixtures/forms-of.mjs');
const { mulberry } = await import(`${VG}rng.js`);
const { pairOf } = await import(`${VG}proto/forms.js`);

const { ok } = cases(process.argv[2]);
const some = (r) => music(Object.fromEntries(MEASURES.map((name) => [name, r()])));
const LANDS = ['arches', 'waves', 'pipes', 'grooves', 'garden', 'clouds', 'whirl', 'stairs'];
const drawn = {};
for (const name of LIT_PLACES) drawn[name] = (await import(`${VG}proto/${LANDS.includes(name) ? name : `kind-${name}`}.js`)).default;
const rnd = (id, k) => mulberry((((id % 256) + 256) % 256) * 977 + k * 13)();

/** A place in one of its builds, as the renderer hands it over. */
function hostOf(name, form, mood, seed = 5) {
  const line = (z) => 26 * Math.sin(z * 0.011 + seed) + 9 * Math.sin(z * 0.031 + seed * 2);
  const s = { x: line(-120), y: 9, z: -120, t: 3, form: 0, far: 1, axisX: 0.4, axisY: 2, path: line, ref: -120 };
  const forms = form ? [form, form] : null;
  const host = { place: name, seed, forms, form, mood, s, at: { s }, P: null, world: (x, y, z) => [x + line(z) + s.axisX, y + s.axisY, z], kit: { rndJs: rnd, song: null, over: {} } };
  if (LANDS.includes(name)) {
    const land = drawn[name];
    const P = land.plan(seed, line, mulberry(seed * 991), forms, mood);
    Object.assign(P, { line, mood, forms });
    host.P = P;
    host.world = (d, y, z) => [line(z) + d, y, z];
    host.kit.over.ground = (x, z) => land.height(P, s, x, z);
  }
  return host;
}
/** An open place as the renderer hands it over: rolling ground, a wall round the way in the tunnel. */
function openHost(name, seed = 5) {
  const line = (z) => 14 * Math.sin(z * 0.011 + seed);
  const s = { x: line(-120), y: 9, z: -120, t: 3, ref: -120 };
  const height = (x, z) => 4 + 3 * Math.sin(x * 0.03) * Math.cos(z * 0.02);
  const wall = (out, z, phi, inset) => { out[0] = line(z) + Math.sin(phi) * (34 - inset); out[1] = 9 - Math.cos(phi) * (22 - inset); out[2] = z; return out; };
  return { place: name, seed, forms: null, form: null, mood: music({}), s, at: { s }, P: null, open: { line, height, wall, axisY: () => 9 }, world: (x, y, z) => [x + line(z), y, z], kit: { rndJs: rnd, song: null, over: {} } };
}
/** Every place there is, the drawn ones in all their forms: `fn(name, form, site, host)`, `host(mood)` makes one. */
const everywhere = (fn) => {
  for (const name of LIT_PLACES) for (const form of formsOf(name)) fn(name, form, siteOf(hostOf(name, form, music({}))), (mood) => hostOf(name, form, mood));
  for (const name of OPEN_PLACES) fn(name, 'open', siteOf(openHost(name)), (mood) => ({ ...openHost(name), mood }));
};
const formsOf = (name) => Object.keys(drawn[name].forms ?? { '': 0 });
const each = (fn) => { for (const name of LIT_PLACES) for (const form of formsOf(name)) fn(name, form, siteOf(hostOf(name, form, music({})))); };
const DRUMS = {
  four: [[1, 0, 1, 0, 1, 0, 1, 0], [0, 0, 1, 0, 0, 0, 1, 0]],
  break: [[1, 0, 0, 1, 0, 1, 0, 0], [0, 0, 1, 0, 0, 0, 1, 1]],
  half: [[1, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 1, 0, 0, 0]],
};

ok('every form of every idea has a place, and a place that has no part for one says why', () => {
  const has = {};
  each((name, form, site) => {
    for (const [idea, forms] of Object.entries(F.FORMS)) {
      const able = Object.keys(forms).filter((f) => site.can(idea, f));
      for (const f of able) (has[`${idea} ${f}`] ??= new Set()).add(`${name} ${form}`);
      if (!able.length) assert.ok(site.why(idea), `${name} ${form}: no ${idea} and no reason`);
    }
  });
  for (const [idea, forms] of Object.entries(F.FORMS)) for (const f of Object.keys(forms)) assert.ok(has[`${idea} ${f}`]?.size, `${idea} ${f} stands nowhere`);
  console.log('   ', Object.entries(has).map(([k, v]) => `${k} ${v.size}`).join(', '));
});

ok('what was picked out by eye is not there, says so, and takes nothing else with it', () => {
  const picked = [
    ['garden', 'grass', 'bars', 'fan'], ['arches', 'nave', 'panels', 'row'], ['stairs', 'steps', 'panels', 'row'], ['arches', 'sunk', 'panels', 'screen'], ['waves', 'ice', 'panels', 'screen'],
    ['arches', 'arena', 'panels', 'screen'], ['arches', 'nave', 'panels', 'stair'], ['waves', 'ice', 'panels', 'stair'], ['arches', 'ruin', 'panels', 'stair'], ['waves', 'ice', 'panels', 'leaves'],
  ];
  let pairs = 0;
  each((name, form, site) => {
    for (const [idea, forms] of Object.entries(F.FORMS)) {
      for (const f of Object.keys(forms)) {
        if (site.can(idea, f)) pairs++;
        if (!picked.some((x) => x.join(' ') === `${name} ${form} ${idea} ${f}`)) continue;
        assert.equal(site.can(idea, f), false, `${name} ${form} ${idea} ${f}`);
        assert.equal(site.idea(idea, f), null);
        assert.match(site.why(idea, f), /picked out/);
      }
    }
  });
  for (const [name, form, idea, f] of [['waves', 'ice', 'panels', 'row'], ['arches', 'nave', 'panels', 'screen'], ['arches', 'sunk', 'panels', 'row'], ['garden', 'grass', 'bars', 'row']]) assert.ok(siteOf(hostOf(name, form, music({}))).can(idea, f), `${name} ${form} ${idea} ${f}`);
  console.log('   ', pairs, 'pairs of a form and a place');
});

ok('what a form draws is whole, no more than the tables hold, and near the way', () => {
  let drew = 0;
  each((name, form, site) => {
    for (const [idea, forms] of Object.entries(F.FORMS)) {
      for (const f of Object.keys(forms).filter((x) => site.can(idea, x))) {
        for (const mood of [music({ dense: 0, loud: 0 }), music({ dense: 1, loud: 1, bass: 1, tempo: 1 })]) {
          const host = hostOf(name, form, mood);
          const show = F.createShow(host, { idea, form: f, move: null });
          assert.equal(show.said.form, f);
          show.drums = DRUMS.break;
          for (const b of [0.1, 5.3, 9.6, 12.7, 15.2, 21.4]) {
            const got = [];
            const pen = {
              stroke: (a, c, m, r, on, voice, more) => got.push([a, c, m ?? [0, 0, 0], r, on, voice, more]),
              sheet: (c, x, y, t, on, voice, more) => got.push([c, x, y, t, on, voice, more]),
            };
            show.begin(host.s);
            const dark = show.step(b, { rhythm: null }, host.s, pen);
            const tag = `${name} ${form} ${idea} ${f} at ${b}`;
            assert.ok(dark >= 0 && dark <= 1, tag);
            assert.ok(got.length > 0, `${tag}: nothing`);
            assert.ok(got.length <= (idea === 'panels' ? 26 : 120), `${tag}: ${got.length}`);
            for (const [a, c, m, r, on, voice, more] of got) {
              assert.ok([...a, ...c, ...m, r, on, voice, more.rest].every(Number.isFinite), `${tag}: not a number`);
              assert.ok(on >= 0 && on <= 1 && more.group >= 0 && more.group < 4, tag);
              const far = Math.hypot(a[0] - host.world(0, 0, a[2])[0], a[1] - host.s.y);
              assert.ok(far < 110, `${tag}: ${far.toFixed(0)} from the way`);
            }
            drew++;
          }
        }
      }
    }
  });
  assert.ok(drew > 500, String(drew));
});

ok('nothing pops: on the flight a thing comes out of the haze, and leaves only once it is passed', () => {
  const bad = {};
  everywhere((name, form, site, make) => {
    for (const [idea, forms] of Object.entries(F.FORMS)) {
      for (const f of Object.keys(forms).filter((x) => site.can(idea, x))) {
        for (const mood of [music({ dense: 0, loud: 0 }), music({ dense: 1, loud: 1 })]) {
          const host = make(mood);
          const show = F.createShow(host, { idea, form: f, move: null });
          show.drums = DRUMS.break;
          let was = null;
          for (let z = -130; z > -330; z -= 0.8) {
            Object.assign(host.s, { z, x: (host.s.path ?? host.open.line)(z) });
            const now = [];
            const put = (p, rest) => now.push([p, rest, z - p[2]]);
            show.begin(host.s);
            show.step(12.9, { rhythm: null }, host.s, { stroke: (a, c, m, r, on, voice, more) => { if (Math.abs(a[2] - c[2]) < 100) put(a.map((v, i) => (v + c[i]) / 2), more.rest); }, // (a string is longer than the eye reaches)
               sheet: (c, x, y, t, on, voice, more) => put(c, more.rest) });
            const lone = (list, other) => list.filter(([p, rest, ahead]) => ahead > 16 && rest > 0.3 && !other.some(([q]) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1.6 && Math.abs(p[1] - q[1]) < 6)); // (it goes up and down with the ground it stands on)
            if (was) for (const [p, rest, ahead] of [...lone(now, was), ...lone(was, now)]) { const key = `${name} ${form} ${idea} ${f}`; if (!bad[key] || bad[key][0] < rest) bad[key] = [Number(rest.toFixed(2)), Math.round(ahead)]; }
            was = now;
          }
        }
      }
    }
  });
  assert.deepEqual(bad, {});
});

/** Hits as the song has them: `list` the beats of the kicks and of the snares; what `createFigure` takes at the beat `b`. */
const hitsAt = ([kicks, snares], b) => {
  const last = (list) => { let no = -1; for (let i = 0; i < list.length; i++) if (list[i] <= b + 1e-9) no = i; return [no, no < 0 ? 99 : b - list[no]]; };
  const [k, ks] = last(kicks);
  const [s, ss] = last(snares);
  return { k, ks, ka: 1, s, ss, sa: 1 };
};
/** Sixteen beats of drums with nothing even about them. */
const REAL = [[0, 1.52, 2.5, 4.02, 5.5, 6.48, 8, 9.03, 10.51, 12, 13, 14, 15.02], [1, 3.02, 5, 6.98, 9, 11, 13.02, 14.98]];

ok('what flashes is full on the hit and gone before the next, on every hit that is played and on nothing else', () => {
  for (const move of Object.keys(F.MOVES)) {
    const fig = F.createFigure(F.figureOf(music({}), DRUMS.four, 3), move);
    const most = (b) => { fig.to(b, hitsAt(REAL, b)); let top = 0; for (let i = 0; i < 12; i++) top = Math.max(top, fig.of(i, 12, i % 2 ? 1 : -1)[0]); return top; };
    const hits = [...REAL[0], ...REAL[1]].sort((x, y) => x - y);
    for (const [i, at] of hits.entries()) {
      if (at >= F.BREATH && at < F.FULL) continue;
      assert.ok(most(at + 0.01) > 0.99, `${move}: ${most(at + 0.01)} on the hit at ${at}`);
      const next = hits[i + 1] ?? 16;
      // (a light that runs along the row is on its way for a while: half a beat, and it is gone as the hit is)
      if (next - at > 0.9) assert.ok(most(next - 0.02) < 0.06, `${move}: ${most(next - 0.02)} is left before ${next}`);
    }
    fig.to(7.9, { k: -1, ks: 99, ka: 0, s: -1, ss: 99, sa: 0 });
    for (let i = 0; i < 12; i++) assert.equal(fig.of(i, 12, 1)[0], 0, `${move}: nothing is played and it burns`);
  }
});

ok('a round: some burn, then more with every hit, half a beat of dark, and all of it for a bar', () => {
  for (const move of Object.keys(F.MOVES)) {
    const fig = F.createFigure(F.figureOf(music({}), DRUMS.four, 3), move);
    const FOUR = [Array.from({ length: 32 }, (_, i) => i / 2), []];
    /** How much of it burns at once, as a hit falls. */
    const share = (from, to) => { let sum = 0; let k = 0; for (let b = from; b < to; b += 0.5) { fig.to(b + 0.01, hitsAt(FOUR, b + 0.01)); for (let i = 0; i < 10; i++) { sum += fig.of(i, 10, i % 2 ? 1 : -1)[0]; k++; } } return sum / k; };
    const [call, build, full] = [share(0, 8), share(9.5, 11.5), share(12, 16)];
    assert.ok(call > 0.08 && call < 0.7 && build > call && full > 0.98, `${move}: ${[call, build, full].map((v) => v.toFixed(2))}`);
    fig.to(11.95, hitsAt(FOUR, 11.95));
    for (let i = 0; i < 10; i++) assert.ok(fig.of(i, 10, 1)[0] < 0.05, move);
  }
});

ok('through a build more and more of it burns', () => {
  for (const move of Object.keys(F.MOVES)) {
    const fig = F.createFigure(F.figureOf(music({}), DRUMS.four, 3), move);
    const share = (build) => { fig.to(2.01, { k: 4, ks: 0.01, ka: 1, s: 3, ss: 0.6, sa: 1 }, build); let n = 0; for (let i = 0; i < 20; i++) if (fig.of(i, 20, i % 2 ? 1 : -1)[0] > 0.5) n++; return n; };
    assert.ok(share(0.2) < share(0.6) && share(0.6) < share(1) && share(1) === 20, `${move}: ${share(0.2)} ${share(0.6)} ${share(1)}`);
  }
});

ok('a voice answers another, and the colours change from bar to bar', () => {
  for (const move of Object.keys(F.MOVES)) {
    const fig = F.createFigure(F.figureOf(music({}), DRUMS.four, 3), move);
    const voices = (k, s, kick) => { fig.to(3, { k, ks: kick ? 0.02 : 9, ka: 1, s, ss: kick ? 9 : 0.02, sa: 1 }); const out = new Set(); for (let i = 0; i < 12; i++) { const [on, v] = fig.of(i, 12, i % 2 ? 1 : -1); if (on > 0.5) out.add(((v % 3) + 3) % 3); } return [...out]; };
    assert.notDeepEqual(voices(0, 0, true), voices(0, 0, false), move);
    assert.notDeepEqual(voices(0, 0, true), voices(4, 2, true), move);
  }
});

ok('the figure is the song\'s: other drums, another figure; the same again, the same', () => {
  const told = (mood, drums, move) => { const fig = F.createFigure(F.figureOf(mood, drums, 3), move); let out = ''; for (let b = 0; b < 11.5; b += 0.25) { fig.to(b); for (let i = 0; i < 8; i++) out += fig.of(i, 8, i % 2 ? 1 : -1)[0] > 0.5 ? 1 : 0; } return out; };
  for (const move of Object.keys(F.MOVES)) {
    const list = Object.values(DRUMS).map((d) => told(music({}), d, move));
    assert.equal(new Set(list).size, 3, move);
    assert.equal(told(music({}), DRUMS.four, move), list[0]);
  }
  assert.notEqual(told(music({ bright: 0 }), DRUMS.four, 'jump'), told(music({ bright: 1 }), DRUMS.four, 'jump'));
});

ok('the chooser: a drop leads now and then and has company else, a groove has it every second phrase, a build all through', () => {
  const pick = createPick();
  const able = { bars: ['row', 'fan', 'stair'], frames: ['nave', 'nest'], panels: ['row'] };
  const mood = music({ loud: 1, dense: 1, tempo: 1 });
  const got = [];
  // a song of 32 beats of groove, 16 of build, 32 of a drop, four times over
  for (let beat = 0; beat < 320; beat++) {
    const at = beat % 80;
    const part = at < 32 ? 'groove' : at < 48 ? 'build' : 'drop';
    const drop = part === 'drop' ? Math.floor(beat / 80) + 1 : null;
    const into = part === 'drop' ? at - 48 : null;
    if (at === 0 || at === 32 || at === 48) pick.gone(beat); // (what was on goes with its part)
    const a = pick.ask({ song: 1, seed: 1, mood, place: 'here', able, beat, bar: Math.floor(at / 4), part, drop, into, build: part === 'build' ? (at - 32) / 16 : 0, left: part === 'drop' ? 80 - at : Infinity });
    if (a) got.push({ ...a, beat, at, part });
  }
  const of = (part) => got.filter((g) => g.part === part);
  assert.equal(of('groove').length, 4, got.map((g) => `${g.beat} ${g.part} ${g.rank}`).join(', '));
  assert.equal(of('build').length, 4);
  assert.ok(of('build').every((g) => g.rank === 'with' && g.at >= 32 + 4 && g.at <= 32 + 12));
  assert.ok(of('drop').length >= 4 && new Set(of('drop').map((g) => Math.floor(g.beat / 80))).size === 4, 'every drop has one');
  assert.ok(of('drop').every((g) => g.at >= 48 + LIGHTS.after), 'never in the clear beats');
  const leads = got.filter((g) => g.rank === 'leads');
  assert.equal(leads.length, 2, 'every second drop is its own');
  assert.ok(leads.every((g) => g.part === 'drop'));
});

ok('a calm song has fewer than a full one, one without a beat none, and a groove far under its loudest none', () => {
  const able = { bars: ['row', 'fan', 'stair'], frames: ['nave', 'nest'], panels: ['row'] };
  const count = (mood, more = {}) => { const pick = createPick(); let n = 0; for (let beat = 0; beat < 640; beat++) if (pick.ask({ song: 1, seed: 1, mood, place: 'here', able, beat, bar: Math.floor(beat / 4) % 8, part: 'groove', ...more })) n++; return n; };
  const [full, calm] = [count(music({ loud: 1, dense: 1, tempo: 1 })), count(music({ loud: 0.1, dense: 0.1, tempo: 0.1 }))];
  assert.ok(full >= 18 && calm >= 8 && calm < full * 0.75, `${full} ${calm}`);
  assert.equal(count(music({}), { part: 'quiet' }), 0);
  assert.equal(count(music({}), { part: 'groove', loud: 0.3 }), 0);
});

ok('one that was cut short comes again with the next phrase, one that played to its end rests first', () => {
  const able = { bars: ['row', 'fan', 'stair'], frames: ['nave', 'nest'], panels: ['row'] };
  const mood = music({ loud: 0.1, dense: 0.1, tempo: 0.1 });
  const begins = (cut) => {
    const pick = createPick();
    const at = [];
    for (let beat = 0; beat < 80; beat++) {
      if (cut && at.length === 1 && beat === at[0] + 5) pick.gone(beat);
      if (pick.ask({ song: 1, seed: 1, mood, place: 'here', able, beat, bar: Math.floor(beat / 4) % 8, part: 'groove', loud: 1 })) at.push(beat);
    }
    return at;
  };
  const [whole, short] = [begins(false), begins(true)];
  assert.equal(short[1] - short[0], LIGHTS.every, `cut short: ${short}`);
  assert.ok(whole[1] - whole[0] > LIGHTS.every, `played out: ${whole}`);
});

ok('no look comes again among the last ones, no form twice running where there is another, every form and move has its share', () => {
  const r = mulberry(77);
  const pick = createPick();
  const count = {};
  const moves = {};
  const looks = [];
  let was = null;
  let shows = 0;
  for (let i = 0; i < 700; i++) {
    const mood = some(r);
    const names = Object.keys(drawn);
    const name = names[Math.floor(r() * names.length)];
    const form = pairOf(drawn[name], i, mood)?.names[0] ?? '';
    const site = siteOf(hostOf(name, form, mood, (i % 50) + 1));
    const able = Object.fromEntries(Object.entries(F.FORMS).map(([idea, forms]) => [idea, Object.keys(forms).filter((f) => site.can(idea, f))]));
    const forms = Object.values(able).flat().length;
    for (let beat = 0; beat < 200; beat++) {
      const got = pick.ask({ song: i, seed: i, mood, place: `${name} ${form}`, able, beat, bar: Math.floor(beat / 4) % 8, part: 'groove' });
      if (!got) continue;
      const look = `${name} ${form} ${got.idea} ${got.form} ${got.move}`;
      if (forms > 2) assert.ok(!looks.slice(-LIGHTS.looks).includes(look), `${look} again`);
      if (forms > 1 && was && was[0] === `${name} ${form}`) assert.notEqual(`${got.idea} ${got.form}`, was[1]);
      looks.push(look);
      was = [`${name} ${form}`, `${got.idea} ${got.form}`];
      shows++;
      count[`${got.idea} ${got.form}`] = (count[`${got.idea} ${got.form}`] ?? 0) + 1;
      moves[got.move] = (moves[got.move] ?? 0) + 1;
    }
  }
  const shares = Object.entries(count).map(([k, v]) => [k, v / shows]).sort((a, b) => b[1] - a[1]);
  console.log(`    ${shows} times; ${shares.map(([k, v]) => `${k} ${(100 * v).toFixed(0)} %`).join(', ')}; ${Object.entries(moves).map(([k, v]) => `${k} ${((100 * v) / shows).toFixed(0)} %`).join(', ')}`);
  assert.equal(shares.length, 12);
  assert.ok(shares[0][1] < 0.24, `${shares[0]}`);
  for (const move of Object.keys(F.MOVES)) assert.ok(moves[move] / shows > 0.06 && moves[move] / shows < 0.36, `${move} ${moves[move]}`);
});

ok('one that leads asks the drop\'s room and tells it; what has the picture goes first', () => {
  const pick = createPick();
  const able = { bars: ['row'], frames: ['nave'], panels: [] };
  const mood = music({ loud: 1, dense: 1, tempo: 1 });
  const told = [];
  const room = { beat: 2, clear: true, may: () => true, took: (name) => told.push(name) };
  const q = { song: 1, seed: 1, mood, able, part: 'drop', drop: 1, room, bar: 1 };
  assert.equal(pick.ask({ ...q, beat: 101, into: 1 }), null);
  assert.ok(pick.wants({ ...q, beat: 101, into: 1 }));
  Object.assign(room, { beat: 6, clear: false });
  assert.equal(pick.ask({ ...q, beat: 106, into: 6 }), null, 'only on a bar');
  Object.assign(room, { beat: 4, clear: false });
  assert.equal(pick.ask({ ...q, beat: 104, into: 4, busy: 'a moment', beside: 'a moment' }), null);
  assert.equal(pick.why, 'a moment');
  const beside = pick.ask({ ...q, beat: 104, into: 4, busy: 'a rush' });
  assert.equal(beside.rank, 'with', 'beside a rush it plays along');
  assert.deepEqual(told, []);
  const next = createPick().ask({ ...q, beat: 104, into: 4 });
  assert.equal(next.rank, 'leads');
  assert.deepEqual(told, ['lights']);
});

ok('the open places have at least two ideas each, not the same ones for all, and all of it whole and near the way', () => {
  const made = {};
  for (const name of OPEN_PLACES) {
    const site = siteOf(openHost(name));
    const ideas = Object.keys(F.FORMS).filter((idea) => Object.keys(F.FORMS[idea]).some((f) => site.can(idea, f)));
    assert.ok(ideas.length >= 2, `${name}: ${ideas}`);
    made[name] = ideas.flatMap((idea) => Object.keys(F.FORMS[idea]).filter((f) => site.can(idea, f)).map((f) => `${idea} ${f}`));
    for (const look of made[name]) {
      const [idea, form] = look.split(' ');
      for (const b of [0.1, 9.6, 12.7]) {
        const host = openHost(name);
        const show = F.createShow(host, { idea, form, move: null });
        assert.equal(show.said.form, form);
        let n = 0;
        const check = (list, on, more) => { n++; assert.ok(list.flat().every(Number.isFinite) && on >= 0 && on <= 1 && more.group >= 0 && more.group < 4, `${name} ${look}: ${JSON.stringify(list)}`); };
        show.begin(host.s);
        show.drums = DRUMS.break;
        show.step(b, { rhythm: null }, host.s, { stroke: (a, c, m, r, on, voice, more) => check([a, c, m ?? [0, 0, 0], [r, voice]], on, more), sheet: (c, x, y, t, on, voice, more) => check([c, x, y, [t, voice]], on, more) });
        assert.ok(n > 1 && n <= (idea === 'panels' ? 26 : 120), `${name} ${look}: ${n}`);
      }
    }
  }
  assert.deepEqual(OPEN_PLACES, ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
  assert.ok(new Set(Object.values(made).map((l) => l.join())).size >= 6, JSON.stringify(made));
});

if (process.argv.includes('table')) {
  each((name, form, site) => console.log([`${name} ${form}`, ...Object.entries(F.FORMS).map(([idea, forms]) => { const able = Object.keys(forms).filter((f) => site.can(idea, f)); return able.length ? able.join(' ') : `(${site.why(idea)})`; })].join(' | ')));
}
console.log(`voidgarden-lights.mjs: ${n} ok`);
