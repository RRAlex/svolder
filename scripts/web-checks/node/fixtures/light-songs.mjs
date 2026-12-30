/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A whole song through the page's own feed, camera and song seam with a light standing in every place it visits, drawn or open (themes/voidgarden/proto/lights-live.js),
// stepped in the page's order; what is drawn is left out. For voidgarden-lights-live.mjs. Deterministic but for the seeds the title gives. Not a test.
//
//   framesOf(song)       a made-up song (rhythm-songs.mjs) as the stream sends it: `[[ms, text], ...]`
//   framesFrom(lines)    frames written down one a line (`make song-parts`, crates/svolder-host/examples/song_frames.rs), the same way
//   playLights(frames, { title, artist, page, places, look, level, each, press, stands })   returns `{ lights, asks, drops, feed, stands, seconds }`:
//     `lights`  `[{ at, to, part, rank, drop, from, ran, place, kind, form, idea, light, move, ended, beside }]`: a light came at the second `at` in the song's `part`, in a drop
//               (`drop` its number) on its beat `from`, and went at `to` after `ran` beats; `rank` 'leads' or 'with'; `beside` what else was on while it was
//     `drops`   `[{ no, at, beats, place, kind, light, why }]`: every drop that is played, the place it fell in, and why no light came (null: one did)
//     `places`  the drawn places a scene may go to (all); `look` one place for every scene; `each(state)` after every step; `press({ t, feed, drop })` before it;
//     (its `up`: how much of a light is there);
//     `page(t)` more of the page's model; `stands` a chooser that has heard other songs
import { createFeed } from '../../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createRig } from '../../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createMemory } from '../../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { createScore } from '../../../../bins/svolderd/web/themes/voidgarden/proto/score.js';
import { pairOf } from '../../../../bins/svolderd/web/themes/voidgarden/proto/forms.js';
import { moodOf } from '../../../../bins/svolderd/web/themes/voidgarden/proto/mood.js';
import { LAND_PLACES, PLACES, hostOfWorld, isPlace } from '../../../../bins/svolderd/web/themes/voidgarden/proto/places.js';
import { createPick } from '../../../../bins/svolderd/web/themes/voidgarden/proto/lights-pick.js';
import { shownOf } from '../../../../bins/svolderd/web/themes/voidgarden/proto/lights-forms.js';
import { siteOf } from '../../../../bins/svolderd/web/themes/voidgarden/proto/lights-places.js';
import { ableOf, createStand, standOf } from '../../../../bins/svolderd/web/themes/voidgarden/proto/lights-live.js';
import { hashStr, mulberry } from '../../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { showOn } from '../../../../bins/svolderd/web/themes/voidgarden/vj/turns.js';

const RATE = 60;
const FRAME_RATE = 30;
const drawn = {};
for (const name of Object.keys(PLACES)) drawn[name] = (await import(`../../../../bins/svolderd/web/themes/voidgarden/proto/${LAND_PLACES.includes(name) ? name : `kind-${name}`}.js`)).default;

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
export function framesOf(song) {
  const out = [];
  for (let i = 0; i < song.seconds * FRAME_RATE; i++) {
    const f = song.frameAt(i / FRAME_RATE);
    out.push([(i * 1000) / FRAME_RATE, JSON.stringify({ t: (i * 1000) / FRAME_RATE, l: b64(f.left), r: b64(f.right), lv: [...f.levels], beat: f.beat, bpm: f.bpm, phase: f.phase })]);
  }
  return out;
}
export const framesFrom = (lines) => lines.map((line) => {
  const f = JSON.parse(line);
  return [f.t, JSON.stringify({ ...f, l: b64(f.l), r: b64(f.r) })];
});

/** What stands for the light that is drawn: `up` how much of it is there, as the nearest thing of it is drawn. */
const unseen = () => {
  const self = {
    objects: [], light: null, show: { turn() {} }, up: 0,
    update(ctx, frame, s, play) { self.up = shownOf(play); },
    rest() { self.up = 0; },
    warm() {}, dispose() {},
  };
  return self;
};
const line = (z) => 26 * Math.sin(z * 0.011) + 9 * Math.sin(z * 0.031);

/** The visit `seed` to `place`: its two forms and the light made for them. */
function visit(place, seed, ctx, lights) {
  const mood = moodOf(ctx.score, seed);
  const pair = pairOf(drawn[place], seed, mood, undefined, ctx.score.before(place, seed));
  const forms = pair?.names ?? null;
  ctx.score.visit(pair !== null, seed);
  if (pair) ctx.score.been(place, seed, forms[0]);
  const at = { s: { x: 0, y: 9, z: -120, t: 0, form: 0, path: line, ref: -120, axisX: 0, axisY: 0 } };
  const P = LAND_PLACES.includes(place) ? drawn[place].plan(seed, line, mulberry(hashStr(`proto:${place}:${seed}`)), forms, mood) : null;
  if (P) Object.assign(P, { line, mood, forms });
  const kit = { rndJs: (a, b) => mulberry(a * 977 + b)(), song: ctx.score, over: { ground: () => 0 } };
  const hosts = (forms ?? [null]).map((form) => ({ place, seed, forms, form, mood, at, P, kit, world: (x, y, z) => [x + line(z), y, z], after() {} }));
  return { place, forms, stand: standOf(kit, hosts, place, mood, seed, ctx, { thrown: () => ({ burning: { value: 0 } }), lights() { const made = unseen(); lights.push(made); return made; } }) };
}

/** The visit `seed` to the open world `place`: rolling ground, a wall round the way in the tunnel. */
function open(place, seed, ctx, lights) {
  const at = { s: { x: 0, y: 9, z: -120, t: 0, form: 0 } };
  const wall = (out, z, phi, inset) => { out[0] = line(z) + Math.sin(phi) * (34 - inset); out[1] = 9 - Math.cos(phi) * (22 - inset); out[2] = z; return out; };
  const host = { place, seed, form: null, mood: null, at, kit: { rndJs: (a, b) => mulberry(a * 977 + b)(), song: ctx.score }, open: { line, height: () => 0, axisY: () => 9, wall: place === 'tunnel' ? wall : undefined }, world: (x, y, z) => [x + line(z), y, z] };
  const made = unseen();
  lights.push(made);
  return { place: null, forms: null, stand: createStand({ pick: ctx.stands, place, seed, sets: [{ form: null, able: ableOf(siteOf(host)), lights: made, after() {} }] }) };
}

export function playLights(frames, { title = 'a song', artist = 'x', page = () => null, places = Object.keys(PLACES), look = null, level = 1, each = null, press = null, stands = createPick() } = {}) {
  const feed = createFeed({ memory: createMemory() });
  const ctx = { score: createScore(), stands, live: false };
  // (a chooser that has heard other songs is not to take this one for the last)
  ctx.score.songs = 1000 * (stands.heard = (stands.heard ?? 0) + 1);
  const rig = createRig({ seed: 1 });
  const terrain = { riverX: () => 0, height: () => 0, kind: 'ground', place: null, tube: null };
  const st = { form: 0 };
  const out = { lights: [], drops: [], feed, stands, seconds: 0 };
  feed.capture({ capture: 'running', sink: 'fake' });
  feed.hello(0, 0);
  let at = null;
  const drawnLights = [];
  let last = null;
  let next = 0;
  let on = null;
  let drop = null;
  const end = frames.at(-1)[0];
  out.seconds = end / 1000;
  for (let i = 1; i <= (end / 1000) * RATE; i++) {
    const now = (i * 1000) / RATE;
    const dt = 1 / RATE;
    const t = now / 1000;
    while (next < frames.length && frames[next][0] <= now) feed.push(frames[next++][1], now);
    press?.({ t, feed, drop, on });
    const got = feed.step(dt, now, {
      page: { host: { track: { headline: typeof title === 'function' ? title(t) : title, artist } }, ...page(t) }, wallMs: now, level,
      places, score: i > 1 ? ctx.score : null, keep: rig.acro().name !== null, stands, show: showOn(ctx), objects: at?.place == null,
    });
    const V = got.vj;
    const { cam } = rig.step(dt, {
      motion: level >= 1 ? 'full' : level > 0 ? 'calm' : 'still', features: got.features, cues: got.cues, director: got.director, events: got.events, vj: V, aspect: 1.6, terrain, budget: null, scenes: feed.vj.scenes, mouse: { x: 0, y: 0 },
    });
    V.gait = rig.fly().gait;
    V.rushLeft = rig.gait().left;
    V.turn = rig.acro().name;
    const { seed, worldKind } = got.director;
    if (!at || at.seed !== seed || at.kind !== worldKind) {
      at?.stand?.dispose();
      const place = look ?? (isPlace(worldKind) ? worldKind : null);
      if (!place) ctx.score.visit(false, seed);
      at = { seed, kind: worldKind, place, forms: null, stand: null, ...(place ? visit(place, seed, ctx, drawnLights) : open(worldKind, seed, ctx, drawnLights)) };
      Object.assign(terrain, { kind: hostOfWorld(place ?? worldKind), place, tube: drawn[place]?.room ?? null });
    }
    const frame = { dt, u: { time: t, loud: got.features.loud, light: level }, director: got.director, vj: V, rhythm: got.rhythm, events: got.events, cues: got.cues, turns: got.turns, live: { raw: got.raw, harmony: got.harmony } };
    ctx.score.step(frame);
    V.room.hear(ctx.score);
    st.form = ctx.score.form;
    at.stand?.update(ctx, frame, st);

    const { fell } = ctx.score;
    if (fell.on && (drop === null || drop.no !== fell.no)) out.drops.push(drop = { no: fell.no, at: t, beats: 0, place: at.place, kind: at.kind, why: null, whys: {}, light: false });
    if (drop && fell.on) {
      drop.beats = fell.beat;
      const why = at.stand ? at.stand.said.why : 'no part for it here';
      if (why && !stands.plays) { drop.whys[why] = (drop.whys[why] ?? 0) + dt; drop.why ??= why; }
    }
    if (on && (!stands.plays || on.stand !== at.stand)) { on.to = t; on.ended = on.said.ended; on = null; }
    if (stands.plays && on === null) {
      const { said } = at.stand;
      if (fell.on) drop.light = true;
      out.lights.push(on = { at: t, to: null, part: said.part, rank: said.rank, drop: fell.on ? drop.no : null, from: fell.on ? fell.beat : ctx.score.pos, bar: ctx.score.bar, ran: 0, place: at.place, kind: at.kind, form: said.form, idea: said.idea, light: said.light, move: said.move, ended: null, beside: new Set(), said, stand: at.stand });
    }
    if (on) {
      if (stands.plays) {
        on.ran = on.said.b;
        for (const [name, is] of [['moment', V.moment.kind], ['hit', V.hit.kind], ['warp', V.warp.kind], ['journey', V.journey.kind], ['drift', V.drift.on], ['rush', V.rushLeft > 0], ['turn', V.turn], ['passage', got.rhythm.on]]) if (is) on.beside.add(`${name} ${is}`);
      } else { on.to = t; on.ended = on.said.ended; on = null; }
    }
    each?.({ up: Math.max(0, ...drawnLights.map((l) => l.up)), t, dt, got, V, score: ctx.score, cam, room: V.room, stands, at, drop, on, rig, feed });
    last = got;
  }
  if (on) { on.to = end / 1000; on.ended = 'the song is over'; }
  at?.stand?.dispose();
  out.last = last;
  return out;
}
