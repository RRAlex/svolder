/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light of a place (./lights.js) in a page that plays music: it is made with the place, ahead of the visit, stands nowhere, and comes when the
// chooser says so (./lights-pick.js). Each of a drawn place's two forms has a light of its own, for one idea; an open place has one light for all its ideas (../layers/stand-lights.js).
// Which form of the idea it takes and how it moves is chosen as it begins, and it flashes on the song's own hits (./lights-beat.js). One that leads has the drop to itself: from the hit until it begins the drop
// is kept free for it, and while it is on nothing else begins (vj/drop-room.js `lend`), the camera opens no rush. One that goes with the rest takes nothing from anybody and goes when something hides the scene.
// Either way the visit stays in the form it is in. It grows out of its places and goes back into them within its own beats; a second drop, a break, a
// pause, a seek or another song take it back at once, and with the scene it is gone.
//
//   createLand(kit, P, name, seed, asked, ctx), createRoom(kit, name, forms, mood, seed, asked, ctx)   the light in a land, in a room; null where neither form has a part for one
//   extraOf(name, forms, mood)    the lamps a room needs for it (./lights-host.js `EXTRA`), 0 where it has none
//   createStand({ pick, place, seed, sets })   the same without what draws it: `sets` one `{ form, able, lights, after }` or null for each form;
//                                 `{ objects, light, update(ctx, frame, s), dispose(), said }`
//   standOf(kit, hosts, name, mood, seed, ctx, make)   the stand of a visit, `hosts` one for each of its forms, `make` what draws it (`{ thrown, lights }`)
//   leadsNow(ctx, frame, soon)    what else has the picture, in words, or null; `soon`: what will not have gone by the beat a light begins
//   hidesNow(ctx, frame, begins)  what a light may not go beside: what hides or repaints the scene, and as it `begins` every moment
//   partOf(score)                 where the song is, as the chooser asks: 'drop', 'build', 'groove' or 'quiet'

import { DROP, PASSES } from '../vj/drop-room.js';
import { showOn } from '../vj/turns.js';
import { tellAnswer } from './lights-answer.js';
import { createHits } from './lights-beat.js';
import { COME, FORMS } from './lights-forms.js';
import { EXTRA, landHost, roomHost } from './lights-host.js';
import { LIGHTS } from './lights-pick.js';
import { siteOf } from './lights-places.js';
import { createLights, createThrown } from './lights.js';
import { SCORE } from './score.js';
import { mod } from '../num.js';

/** The frames one of everything is drawn unseen after the place is there. */
const WARM = 3;
/** The beats the count jumps by at once when the music goes on from another place; fewer than a bar it puts right as it listens. */
const SEEK = 4;
/** How far from either end a place counts as in one of its forms. */
const WHOLE = 0.02;
/** After its last round it is there for the next one's first beat, and goes with it. */
const TAIL = 1;
/** So many beats a build may be out of sight before its light goes, and how fast it goes on the drop's hit, beats. */
const LOST = 2;
const ON_HIT = 0.12;
const NONE = Object.freeze({});

export const ableOf = (site) => Object.fromEntries(Object.keys(FORMS).map((idea) => [idea, Object.keys(FORMS[idea]).filter((form) => site.can(idea, form))]));
const some = (able) => Object.values(able).some((forms) => forms.length > 0);
const changes = (V) => (V.zoom?.stage || V.warp.kind || V.journey.kind ? 'a change of scene' : null);

export function leadsNow(ctx, frame, soon = false) {
  const V = frame.vj ?? null;
  if (!V) return null;
  if (changes(V)) return changes(V);
  if (V.turn) return 'a figure of the camera';
  const show = showOn(ctx);
  if (show && show !== 'stand') return 'a big show';
  // (these go with a drop's hit, and a rush that carried into the drop ends with its clear beats)
  if (soon) return null;
  if (V.rushLeft > 0) return 'a rush';
  if (V.playing) return 'the drop\'s own run';
  if (V.moment.kind || V.drift?.on) return 'a moment';
  if (V.hit.kind) return 'a hit';
  if (frame.rhythm?.on) return 'a passage';
  return null;
}

export function hidesNow(ctx, frame, begins = false) {
  const V = frame.vj ?? null;
  if (!V) return null;
  if (changes(V)) return changes(V);
  const show = showOn(ctx);
  if (show && show !== 'stand') return 'a big show';
  for (const kind of [V.moment.kind, V.hit.kind]) if (kind && (begins || PASSES[kind] === 'hides')) return 'a pass over the picture';
  return null;
}

export const partOf = (score) => (score.fell.on ? 'drop' : score.part === 'build' ? 'build' : score.part === 'groove' || (score.part === 'drop' && score.beat > 0.5) ? 'groove' : 'quiet');

export function createStand({ pick, place, seed, sets }) {
  const made = sets.filter(Boolean);
  const hits = createHits();
  const s = { on: null, begins: 0, beats: 0, no: 0, song: null, cut: 0, one: 0, b: 0, warm: 0, asked: null, due: false, room: null, score: null, claimed: false, part: null, rank: null, lost: 0, fast: false };
  const play = { b: 0, one: 0, beats: 0, cut: 0, hits: null, build: null };
  const said = { place, form: null, idea: null, light: null, move: null, part: null, rank: null, why: null, ended: null, b: 0 };

  /** Everybody else has the drop again. */
  function release() {
    if (!s.claimed) return;
    s.claimed = false;
    s.room?.lend(null);
    pick.holds = false;
    pick.leads = false;
  }
  function claim(room) {
    s.claimed = true;
    s.room = room;
    room?.lend('lights');
    pick.holds = true;
  }
  /** The visit may go over to its other form, or may not. */
  function stays(score, on) {
    if (score) s.score = score;
    s.score?.stay(on);
  }
  function end(how, score = null) {
    s.on.lights.rest();
    s.on = null;
    said.ended = how;
    pick.plays = false;
    if (how !== 'done' && score) pick.gone(score.pos);
    release();
    stays(null, false);
  }

  /** What the chooser is asked with, now or for the drop that is about to come. */
  const askOf = (set, ctx, frame, score, part, drop, into) => {
    const V = frame.vj ?? NONE;
    const heard = frame.rhythm?.song ?? null;
    return {
      song: `${score.run}:${score.songs}`,
      seed: frame.director?.worldSeed?.(0) ?? seed,
      mood: score.mood,
      place: `${place} ${set?.form ?? ''}`,
      able: set?.able ?? NONE,
      beat: score.pos,
      bar: score.bar,
      part,
      build: score.build,
      drop,
      into,
      loud: heard?.top > 0 ? heard.fast / heard.top : 1,
      sure: score.drop.sure,
      room: V.room ?? null,
      busy: leadsNow(ctx, frame, part === 'drop' && into < DROP.clear),
      beside: hidesNow(ctx, frame, true),
      left: part === 'drop' ? Math.min(SCORE.dropBeats - into, 4 * (V.sceneMost ?? Infinity)) : Infinity,
    };
  };

  function consider(ctx, frame, st, score) {
    const { fell } = score;
    const { form } = st;
    const set = form < WHOLE ? sets[0] : form > 1 - WHOLE ? sets[1] ?? null : null;
    const part = partOf(score);
    const beat = Math.floor(fell.on ? fell.beat : score.pos);
    const key = `${fell.no} ${part} ${beat}`;
    if (key === s.asked) return;
    s.asked = key;
    pick.near = false;
    const room = frame.vj?.room ?? null;
    // (another drop took it back)
    if (s.claimed && room && room.lent === null) release();
    if (!fell.on) {
      release();
      // a drop that is as good as there: the camera opens no rush into it
      pick.near = frame.director?.pending === 'drop' && pick.wants(askOf(set, ctx, frame, score, part, fell.no + 1, 0));
      if (pick.near) return;
    } else if (beat < LIGHTS.after) {
      const wants = pick.wants(askOf(set, ctx, frame, score, part, fell.no, beat));
      said.why = pick.why;
      if (wants && !s.claimed) { claim(room); stays(score, true); } else if (!wants && s.claimed) { release(); stays(score, false); }
      return;
    }
    const got = pick.ask(askOf(set, ctx, frame, score, part, fell.on ? fell.no : null, beat));
    said.why = pick.why;
    if (!got) {
      if (s.claimed) { release(); stays(score, false); }
      return;
    }
    if (got.rank === 'leads') { if (!s.claimed) claim(room); pick.leads = true; } else release();
    pick.plays = true;
    pick.idea = got.idea;
    stays(score, true);
    const at = fell.on ? fell.beat : score.pos;
    Object.assign(s, { on: set, begins: beat, beats: part === 'build' ? Infinity : got.beats + TAIL, no: fell.no, song: `${score.run}:${score.songs}`, cut: 0, b: at - beat, part, rank: got.rank, lost: 0, fast: false });
    Object.assign(said, { form: set.form, idea: got.idea, light: got.form, move: got.move, part, rank: got.rank, ended: null });
    s.one = mod(Math.round((frame.director?.beat ?? 0) - s.b), 4);
    hits.begin(score);
    set.lights.show.turn(got.form, got.move, got.idea);
  }

  /** Why the light on show has to go now, or null. */
  function cutBy(ctx, frame, score, beats) {
    const { fell } = score;
    if (`${score.run}:${score.songs}` !== s.song || frame.director?.trackFade) return 'another song';
    if (score.quiet) return 'a pause';
    if (frame.cues?.seek || Math.abs(score.slip) >= SEEK) return 'a seek';
    if (s.part === 'drop') {
      if (fell.no !== s.no) return 'another drop';
      if (!fell.on) return 'the drop is over';
    } else {
      if (fell.on) { s.fast = true; return 'the drop'; }
      const part = partOf(score);
      s.lost = part === s.part ? 0 : s.lost + beats;
      if (s.part === 'groove' && part === 'build' && score.build >= LIGHTS.build) return 'a build';
      if (s.lost > (s.part === 'build' ? LOST : 0.5)) return s.part === 'build' ? 'no build any more' : 'a break';
    }
    return s.rank === 'with' ? hidesNow(ctx, frame) : null;
  }

  return {
    objects: made.flatMap((set) => set.lights.objects),
    light: made[0]?.lights.light ?? null,
    said,
    update(ctx, frame, st) {
      const score = ctx.score ?? null;
      const live = ctx.live !== true && score !== null;
      if (live && !s.due) { s.due = true; pick.due = made.map((set) => Object.keys(set.able).find((idea) => set.able[idea].length)); }
      if (live && !s.on) consider(ctx, frame, st, score);
      if (!s.on) {
        if (s.warm < WARM) {
          s.warm++;
          for (const set of made) { if (s.warm < WARM) set.lights.warm(); else set.lights.rest(); }
        }
        made[0].after(1, 0);
        if (live) tellAnswer(ctx, null);
        return;
      }
      s.warm = WARM;
      const { fell } = score;
      const dt = Math.min(Math.max(frame.dt ?? 0, 0), 0.1);
      const beats = dt * score.bps;
      const why = said.ended ?? cutBy(ctx, frame, score, beats);
      if (why !== null) { said.ended = why; s.cut += dt > 0 ? beats / (s.fast ? ON_HIT : COME.cut) : 1; }
      // its own beat runs on evenly, and the song's pulls it
      s.b += beats;
      if (why === null) {
        if (s.part !== 'drop' && score.slip) s.begins += score.slip;
        const off = (s.part === 'drop' ? fell.beat : score.pos) - s.begins - s.b;
        s.b += Math.abs(off) > 1 ? off : off * Math.min(1, dt * 4);
      }
      said.b = s.b;
      if (s.cut >= 1 || s.b >= s.beats || score.level <= 0) {
        for (const set of made) set.lights.rest();
        end(said.ended ?? 'done', score);
        made[0].after(1, 0);
        tellAnswer(ctx, null);
        return;
      }
      Object.assign(play, { b: s.b, one: s.one, beats: s.beats, cut: s.cut, hits: hits.step(score), build: s.part === 'build' ? score.build : null, level: score.level, bps: score.bps });
      s.on.lights.update(ctx, frame, st, play);
      tellAnswer(ctx, s.on.lights.burns ?? null);
      for (const set of made) if (set !== s.on && set.lights !== s.on.lights && set.lights.objects.length) set.lights.rest();
    },
    dispose(ctx = null) {
      if (s.on) { end('another scene', s.score); if (ctx) tellAnswer(ctx, null); }
      if (s.claimed) { release(); stays(null, false); }
      if (s.due) pick.near = false;
      for (const set of made) set.lights.dispose();
    },
  };
}

/** The stand of the visit whose forms `hosts` stand for, or null; `make` what draws it. */
export function standOf(kit, hosts, name, mood, seed, ctx, make = { thrown: createThrown, lights: createLights }) {
  if (ctx.still || !ctx.stands) return null;
  const pick = ctx.stands;
  const all = hosts.map((host) => ableOf(siteOf(host)));
  if (!all.some(some)) return null;
  const ideas = pick.plan({ place: name, forms: hosts.map((host) => host.form), able: all, mood, seed });
  const thrown = make.thrown(kit);
  const sets = hosts.map((host, i) => {
    const idea = ideas[i];
    const lights = idea && make.lights(host, { idea }, thrown);
    return lights ? { form: host.form, able: { [idea]: all[i][idea] }, lights, after: (k, n) => { thrown.burning.value = n; host.after(k, n); } } : null;
  });
  return createStand({ pick, place: name, seed, sets });
}

const numbers = (forms) => (forms ? forms.map((_, i) => i) : [0]);
export const createLand = (kit, P, name, seed, asked, ctx) => standOf(kit, numbers(P.forms).map((no) => landHost(kit, P, name, seed, no)), name, P.mood, seed, ctx);
export const createRoom = (kit, name, forms, mood, seed, asked, ctx) => standOf(kit, numbers(forms).map((no) => roomHost(kit, name, forms, mood, seed, no)), name, mood, seed, ctx);
const bare = { rndJs: () => 0, song: null, over: {} };
export const extraOf = (name, forms, mood) => (numbers(forms).some((no) => some(ableOf(siteOf(roomHost(bare, name, forms, mood, 0, no))))) ? EXTRA : 0);
