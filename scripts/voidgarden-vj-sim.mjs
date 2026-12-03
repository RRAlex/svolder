/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A simulated evening of Void Garden's live VJ: the conductor (themes/voidgarden/vj/) over the song
// fixtures of scripts/web-checks/node/fixtures/vj-songs.mjs, one track after another through the real
// director, printing one line per event (time into the evening, the part, the event, its kind or
// tokens, the surprise budget's tokens). It is the tuning harness of the surprise numbers
// (`TUNING`, vj/surprise.js): run it, look at the spread, edit the table, run it again.
// Run: node scripts/voidgarden-vj-sim.mjs [--hours 2] [--rate 20] [--seed 1] [--motion full|calm|still]
//      [--accents] [--tune key=value ...]  (a nested key as cost.hit=0.3)
import { levelOf } from '../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { createFeed } from '../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createMemory } from '../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { RARE } from '../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { TUNING } from '../bins/svolderd/web/themes/voidgarden/vj/surprise.js';
import { songOf } from './web-checks/node/fixtures/vj-songs.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const hours = Number(flag('hours', 2));
const rate = Number(flag('rate', 20));
const seed = Number(flag('seed', 1));
const motion = flag('motion', 'full');
const accents = args.includes('--accents');
args.forEach((a, i) => {
  if (a !== '--tune') return;
  const [path, value] = args[i + 1].split('=');
  const keys = path.split('.');
  const leaf = keys.pop();
  const table = keys.reduce((t, k) => t?.[k], TUNING);
  if (!table || !(leaf in table)) throw new Error(`--tune ${path}: not a TUNING key`);
  table[leaf] = Number(value);
});

/** The evening's playlist: a mix of the fixtures' kinds, each track about three minutes. */
const KINDS = ['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense'];
const clock = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}`;

const store = new Map();
const memory = createMemory({
  store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
});
const feed = createFeed({ memory });
const level = levelOf(motion, false);
const total = hours * 3600;
const counts = {};
const rares = [];
let T = 0;
let track = 0;
feed.director.state.seed = 12.34 + seed;

console.log(`# tuning ${JSON.stringify(TUNING)}`);
console.log('# time      part      event      what                      tokens');
while (T < total) {
  const kind = KINDS[track % KINDS.length];
  const song = songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
  if (track > 0) feed.director.track(`track ${track}`, `artist ${seed + track}`);
  for (const step of song.steps(rate)) {
    const t = T + step.t;
    if (t > total) break;
    const events = feed.director.step(step.dt, {
      frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
    });
    feed.vj.step(step.dt, {
      director: feed.director.state,
      values: step.values,
      events,
      level,
      afford: { drift: 1, vjfx: true },
      wallMs: t * 1000,
      jump: (index, cover) => feed.director.jump(index, cover),
    });
    for (const e of events) {
      if (!e.type.startsWith('vj-') || (e.type === 'vj-accent' && !accents)) continue;
      counts[e.type] = (counts[e.type] ?? 0) + 1;
      const what = e.kind ?? e.part ?? (e.cat ? `${e.cat} ${e.item}` : e.amp !== undefined ? e.amp.toFixed(2) : '');
      for (const [cat, list] of Object.entries(RARE)) if (e.type === `vj-${cat}` && list.includes(e.kind)) rares.push(t);
      console.log(`${clock(t)}  ${String(feed.vj.V.part).padEnd(8)}  ${e.type.padEnd(9)}  ${String(what).padEnd(24)}  ${feed.vj.V.tokens.toFixed(1)}`);
    }
  }
  T += song.seconds;
  track++;
}
console.log(`# ${track} tracks, ${hours} h: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`# rares: ${rares.length} (${rares.map(clock).join(' ')}); memory ${memory.size()} entries`);
