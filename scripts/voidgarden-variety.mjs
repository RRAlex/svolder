/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How varied Void Garden's scenes are: the shares of each kind of scene, land, sky, plants, water and
// colour program, and how often one comes back right away, for the `S` and `N` keys (many tracks, a
// dozen presses each, one memory through all of them), for page loads during one song and for two hours of live play (the VJ over the
// song fixtures, as voidgarden-vj-sim.mjs runs it). Run it again for every new land.
// Run: node scripts/voidgarden-variety.mjs [--tracks 3000] [--presses 12] [--loads 3000] [--hours 2] [--root <another tree>]
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The modules of the tree at `root` (this one, or another build to set beside it). */
export async function load(root = HERE) {
  const at = (p) => import(pathToFileURL(path.resolve(root, p)).href);
  const theme = 'bins/svolderd/web/themes/voidgarden';
  const [director, conductor, memory, sky, land, feed, songs, song, scenes, pick, places] = await Promise.all([
    at(`${theme}/director.js`), at(`${theme}/vj/conductor.js`), at(`${theme}/vj/memory.js`),
    at(`${theme}/layers/sky-kinds.js`), at(`${theme}/layers/land.js`), at(`${theme}/scene-wire.js`), at('scripts/web-checks/node/fixtures/vj-songs.mjs'),
    at(`${theme}/vj/song.js`), at(`${theme}/vj/scenes.js`), at(`${theme}/scene-pick.js`),
    at(`${theme}/proto/places.js`).catch(() => ({ PLACES: {} })), // (an older tree has none)
  ]);
  return { ...land, ...director, ...conductor, ...memory, ...sky, ...feed, ...songs, ...song, ...scenes, ...pick, ...places };
}

/** What a scene is made of, by name. */
export const sceneOf = (m, seed, kind) => ({ seed, colours: m.programOf(seed, null), ...m.kindsOf(seed), ...(m.landOf ? { land: m.landOf({ kind, seed }) } : null), kind });

/** A memory whose clock ticks once for each thing seen, so the order of what was seen is kept. */
export function ticking(m, { store = null, fill = false } = {}) {
  const memory = m.createMemory({ store });
  memory.load();
  let tick = 0;
  if (fill) {
    const all = {
      kind: ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data'],
      sky: m.MOODS.map((x) => x.name), colours: m.PROGRAMS,
    };
    for (let s = 0; s < 3000; s++) for (const [cat, item] of Object.entries(m.kindsOf(s * 0.77))) memory.see(`world:${cat}`, item, ++tick);
    for (const [cat, items] of Object.entries(all)) for (const item of items) memory.see(`world:${cat}`, item, ++tick);
  }
  return { ...memory, see: (cat, item) => memory.see(cat, item, ++tick) };
}

/** `tracks` tracks of `presses` presses each (`keys`: `S`, `N` or both by turns at random) through one
 * memory: each track's scenes in the order shown, its own first one first, those `S` drew marked `stay`. */
export function pressRuns(m, { tracks = 3000, presses = 12, keys = 'SN', memory = ticking(m) } = {}) {
  const vj = m.createVj({ memory });
  const runs = [];
  let rand = 1;
  for (let t = 0; t < tracks; t++) {
    const director = m.createDirector({ memory });
    const loud = [0.1, 0.35, 0.7][t % 3];
    const input = {
      raw: { bass: 0, mid: 0, high: 0, peak: false }, values: { loud, flux: 0, width: 0.5 },
    };
    director.state.seed = m.seedOf(`track ${t}`, `artist ${t % 97}`);
    director.state.places = Object.keys(m.PLACES);
    director.step(4, input);
    const run = [];
    const show = (stay) => {
      vj.reseed(director.state.seed, director.state.worldKind);
      run.push({ ...sceneOf(m, director.state.seed, director.state.worldKind), stay });
    };
    show(false);
    for (let p = 0; p < presses; p++) {
      rand = (rand * 48271) % 2147483647;
      const key = keys.length > 1 ? keys[Math.floor((rand / 2147483647) * keys.length)] : keys;
      director.explore(key === 'S' ? 'seed' : 'scene');
      for (let i = 0; i < 20 && !director.step(0.5, input).some((e) => e.type === 'reseed'); i++);
      show(key === 'S');
    }
    runs.push(run);
  }
  return runs;
}

/** `loads` page loads during one song, a minute apart: the scene each opens on, with its number (`at`), as one run. Each load is
 * a page of its own (a feed and a memory over the one `store`), told a moment to draw its number from and saved as it is left;
 * `visit` is the feed's, `kinds` and `places` what may open (all of them by default). */
export function openRuns(m, {
  loads = 200, store = keptStore(), visit = null, kinds = null, places = Object.keys(m.PLACES), title = 'Song', artist = 'Artist', start = 1.7e12,
} = {}) {
  const run = [];
  for (let i = 0; i < loads; i++) {
    const wallMs = start + i * 60000.7;
    const memory = m.createMemory({ store });
    memory.load();
    const feed = m.createFeed({ memory, visit, draw: wallMs, opens: { kinds, places } });
    feed.step(1 / 60, 0, { page: { host: { track: { headline: title, artist } } }, wallMs });
    const d = feed.director.state;
    const weather = m.weatherOf({ kind: d.worldKind, seed: d.seed });
    if (weather) memory.see('world:weather', weather, wallMs); // (as the page does once the scene shows it)
    memory.save();
    run.push({ ...sceneOf(m, d.seed, d.worldKind), at: d.world, weather, look: m.lookOf(d.opened) });
  }
  return [run];
}

/** A `localStorage` of its own. */
export function keptStore() {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
}

/** `hours` of the live VJ over the song fixtures: the scenes in the order shown, as one run (a scene a part of
 * a song brought back is marked `back`). `stats`, when given, is filled with how the changes met the music: each
 * drop the director heard, whether a world change started with it (from the pending warning to a second after),
 * whether a world asked for a bar or more before stood ready when the drop was first heard, and the bars between
 * each world asked for and its change. `rate` is the stream's own 30 a second or more: with fewer steps the fixtures' song
 * plays slower than its clock, and every part lasts longer. */
export function liveRun(m, { hours = 2, rate = 30, seed = 1, stats = null } = {}) {
  const memory = m.createMemory({});
  const feed = m.createFeed({ memory });
  const song = m.createSong();
  const kinds = ['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense'];
  const run = [];
  const drops = [];
  const changes = [];
  let T = 0;
  let shown = null;
  let told = null;
  let asked = null;
  let pendingWas = null;
  let heard = null;
  feed.director.state.seed = 12.34 + seed;
  feed.director.state.places = Object.keys(m.PLACES);
  for (let track = 0; T < hours * 3600; track++) {
    const kind = kinds[track % kinds.length];
    const tune = m.songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
    if (track > 0) feed.director.track(`track ${track}`, `artist ${seed + track}`);
    for (const step of tune.steps(rate)) {
      const t = T + step.t;
      if (t > hours * 3600) break;
      const events = feed.director.step(step.dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
      });
      const d = feed.director.state;
      if (d.seed !== shown) {
        shown = d.seed;
        feed.vj.reseed(d.seed, d.worldKind);
        run.push(sceneOf(m, d.seed, d.worldKind));
      }
      const bar = Math.floor(d.beat / 4);
      if (d.pending === 'drop' && pendingWas !== 'drop' && d.section !== 'drop') {
        heard = { t, ready: asked !== null && bar > asked.bar };
      }
      pendingWas = d.pending;
      feed.vj.step(step.dt, {
        director: d, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true }, song: told,
        wallMs: t * 1000, jump: (index, cover, k) => feed.director.jump(index, cover, events, k),
      });
      for (const e of events) {
        if (e.type === 'vj-prepare') {
          if (e.kind === null) asked = null;
          else if (asked?.seed !== e.seed) asked = { seed: e.seed, bar };
        } else if (e.type === 'vj-warp' || e.type === 'vj-journey') {
          changes.push({ t, journey: e.type === 'vj-journey' ? e.kind : null, lead: asked ? bar - asked.bar : 0 });
          asked = null;
        } else if (e.type === 'vj-back') {
          // (the scene it names is the last one listed, or the one the next step lists)
          if (run[run.length - 1].seed === e.seed) run[run.length - 1].back = true;
          else run.push({ ...sceneOf(m, e.seed, d.worldKind), seed: e.seed, back: true });
          shown = e.seed;
        } else if (e.type === 'section' && e.section === 'drop') {
          drops.push({ t, age: feed.vj.scenes.bars, ready: heard && t - heard.t < 5 ? heard.ready : asked !== null && bar > asked.bar });
          heard = null;
        }
      }
      told = song.step(step.dt, { frame: step.frame, director: d, events });
    }
    T += tune.seconds;
  }
  if (stats) {
    for (const drop of drops) {
      stats.drops = (stats.drops ?? 0) + 1;
      // (a cut is owed where the scene had been up a drop's least, 8 bars, when the drop landed)
      const cut = changes.some((c) => c.t >= drop.t - 4.5 && c.t <= drop.t + 1);
      if (cut) stats.cuts = (stats.cuts ?? 0) + 1;
      else if (drop.age >= m.SCENE.dropBars) stats.lost = (stats.lost ?? 0) + 1;
      if (!drop.ready) stats.notReady = (stats.notReady ?? 0) + 1;
    }
    for (const c of changes) {
      stats.changes = (stats.changes ?? 0) + 1;
      if (c.lead < 1) stats.early = (stats.early ?? 0) + 1;
      if (c.journey) stats.journeys = (stats.journeys ?? 0) + 1;
    }
  }
  return [run];
}

/** The shares and the comebacks of `runs` (the scenes a key or the VJ brought: all but each run's first). A place
 * drawn anew (`S`) is one place still: no comeback of its kind or its land, and no other visit of its kind. */
export function tally(runs) {
  const cats = ['kind', 'land', 'sky', 'flora', 'water', 'colours'];
  const shares = Object.fromEntries(cats.map((c) => [c, {}]));
  const again = { kind: 0, sky: 0, colours: 0, landWithin4: 0 };
  let n = 0;
  let back = 0;
  for (const run of runs) {
    const lands = [run[0].land];
    for (let i = 1; i < run.length; i++) {
      if (run[i].stay) lands.pop();
      lands.push(run[i].land);
      if (run[i].back) {
        back++;
        continue;
      }
      n++;
      for (const c of cats) if (c !== 'kind' || !run[i].stay) shares[c][run[i][c]] = (shares[c][run[i][c]] ?? 0) + 1;
      for (const c of run[i].stay ? ['sky', 'colours'] : ['kind', 'sky', 'colours']) if (run[i][c] === run[i - 1][c]) again[c]++;
      if (!run[i].stay && lands.slice(-4, -1).includes(run[i].land)) again.landWithin4++;
    }
  }
  for (const share of Object.values(shares)) {
    const all = Object.values(share).reduce((a, b) => a + b, 0);
    for (const k of Object.keys(share)) share[k] /= all;
  }
  for (const k of Object.keys(again)) again[k] /= n;
  return { n, back, shares, again };
}

const pc = (v) => `${(100 * v).toFixed(1)}%`;

function print(title, t) {
  console.log(`\n## ${title} (${t.n} scenes${t.back ? `, and ${t.back} a part of a song brought back, counted apart` : ''})`);
  console.log(`right after the scene before: same kind ${pc(t.again.kind)}, same sky ${pc(t.again.sky)}, same colour program ${pc(t.again.colours)}; a land back within 4 scenes ${pc(t.again.landWithin4)}`);
  for (const [cat, share] of Object.entries(t.shares)) {
    const list = Object.entries(share).sort((a, b) => b[1] - a[1]);
    console.log(`${cat.padEnd(8)}${String(list.length).padStart(3)} met: ${list.map(([k, v]) => `${k} ${pc(v)}`).join(', ')}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i < 0 ? fallback : args[i + 1];
  };
  const m = await load(path.resolve(flag('root', HERE)));
  const tracks = Number(flag('tracks', 3000));
  const presses = Number(flag('presses', 12));
  for (const keys of ['S', 'N', 'SN']) {
    print(`${keys === 'SN' ? 'S and N mixed' : `${keys} alone`}, ${tracks} tracks x ${presses}`, tally(pressRuns(m, { tracks, presses, keys })));
  }
  const firsts = pressRuns(m, { tracks, presses: 0 }).map((r) => r[0]);
  print('each track\u2019s own first scene', tally(firsts.map((s) => [{}, s])));
  const loads = Number(flag('loads', 3000));
  print(`${loads} page loads during one song, the ground alone open`, tally(openRuns(m, { loads, kinds: ['ground'], places: [] })));
  print(`${loads} page loads during one song, every kind open`, tally(openRuns(m, { loads })));
  const hours = Number(flag('hours', 2));
  const stats = {};
  print(`${hours} h of live play`, tally(liveRun(m, { hours, stats })));
  for (let seed = 2; seed <= 6; seed++) liveRun(m, { hours, stats, seed });
  const of = (n, all) => `${n ?? 0} of ${all} (${pc((n ?? 0) / all)})`;
  const say = (title, x) => console.log(`${title}: drops with a world change ${of(x.cuts, x.drops)}, drops that found the scene old enough and lost their cut ${of(x.lost, x.drops)}; no world made ready a bar before the drop was heard ${of(x.notReady, x.drops)}; changes whose world was asked under a bar before ${of(x.early, x.changes)}; journeys ${of(x.journeys, x.changes)}`);
  console.log('');
  say(`six evenings of ${hours} h`, stats);
  // many drops come before a scene's least is over, so a second round lowers the least to 2 bars: every drop is then
  // owed a cut
  const young = {};
  const least = { minBars: m.SCENE.minBars, dropBars: m.SCENE.dropBars };
  Object.assign(m.SCENE, { minBars: [2, 2], dropBars: 2 });
  for (let seed = 1; seed <= 6; seed++) liveRun(m, { hours, stats: young, seed });
  Object.assign(m.SCENE, least);
  say('the same with a scene\u2019s least at 2 bars', young);
}
