/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The page's hand on the volume of a device: the one way a press, a touch or a drag gets to svolderd,
// which counts them. Each gesture (volume-gestures.js) gets the next number, and every post carries all
// those that svolderd has not said it has, the oldest first. It takes a number once, so a post that is
// lost, comes twice or comes late changes nothing. Nothing here skips a gesture, adds two up or waits
// for the device.
//
// What is drawn (`step`) is the goal svolderd told last with the gestures it does not have yet on top.
// Of two goals of one run the one with the higher `n` is newer, whichever came first; a goal of a run
// not heard of before is newer than any.
//
// The page lets go of the volume where nobody can see any more what a gesture does: the stream is
// lost, the page is hidden or left, another device is shown. What svolderd has not said it has is
// then one gesture, "no higher than what was drawn", which raises nothing and may be done twice.
//
// A raise that the person was told is not done may be done yet, for its post may still be under way or
// may have arrived without an answer. So whatever is sent after it goes behind such a gesture too, at
// the level drawn without that raise (`takeBack`).

import { NO_ANSWER } from './api.js';
import { REOPEN_MS } from './stream.js';
import { counted, mayRaise, pointerAt } from './volume-gestures.js';
import { REFUSED } from './write.js';

/** How long after the last gesture they are still sent, as long as svolderd keeps a lowering for a
 * device that is away (`LOWERING_KEPT`), in milliseconds. */
export const KEPT_MS = 10_000;

/** How many posts may be on their way at once; what is made meanwhile goes with the next. A browser has
 * six connections to one server for all its tabs, and the streams take some of them. */
export const POSTS = 2;

/** The longest body svolderd takes, in bytes (`MAX_BODY` in web/auth.rs); a post has one for each character. */
export const POST_MAX = 16 * 1024;

/** What a person is told whose lower volume had no answer. */
export const NOT_LOWERED = 'The volume may not be lower: svolder did not answer.';

/** A name no other page has: `crypto.randomUUID` is missing on a page without https. */
const newName = () => Array.from(
  globalThis.crypto.getRandomValues(new Uint32Array(3)), (part) => part.toString(36),
).join('-');

/** Whether a gesture is to have the volume lower, or to end its way up. */
const lowers = ({ do: what, by, raw, shown }) => what === 'stop' || what === 'most'
  || (what === 'press' && by < 0) || (what === 'level' && raw < shown);

/**
 * The hand over `store`, sending with `post` (api.js's), saying things with `toast`. `reload` loads the
 * page again (an svolderd that takes no gestures serves a page that sends it none), `name` is what this
 * page calls itself, `again` how long a post may go unanswered before the next goes out, and how long
 * the page waits after two that failed.
 */
export function createVolumeHand({
  store, post, toast, reload = () => {}, name = newName(), again = REOPEN_MS, kept = KEPT_MS,
}) {
  const hands = new Map();
  const listeners = new Set();

  function handOf(url) {
    if (!hands.has(url)) {
      hands.set(url, {
        url,
        /** The number of the last gesture made, of the last one ever sent, and of the last one svolderd
         * has said it has. */
        made: 0,
        sent: 0,
        taken: 0,
        /** The gestures svolderd has not said it has: `{ n, does, at, run, lowers, back, settle, done }`,
         * `at` when it was made by the clock, `back` for one of `takeBack`'s. */
        waiting: [],
        /** The posts without an answer: `{ first, last, raise, drag, late, aborter, timer }`, `raise` the
         * number of its last gesture that may raise. */
        out: [],
        /** The highest `raise` of the posts that ended with no word of svolderd's. */
        lost: 0,
        /** Whether svolderd refused the gesture of `takeBack` that waits: it goes with the next one made, or
         * once svolderd says something. */
        refused: false,
        failed: 0,
        /** The newest goal, whether the model was read since it came, and the runs before its own. */
        goal: null,
        stale: false,
        over: new Set(),
        /** Where the pointer was with the last gesture svolderd has. */
        pointer: null,
        /** The goal this page's own gestures made, while it is the goal. */
        own: null,
        /** The number of the last gesture the person was told was not done. */
        told: 0,
        /** The raise that was let go of as the stream was lost, while nobody knows whether it is done:
         * `{ n, raw }`, its number and where it was to take the volume. */
        unsaid: null,
        volume: null,
        planned: false,
        retry: 0,
        end: 0,
      });
    }
    return hands.get(url);
  }

  /** The volume of the model, or the last one held of a device the page shows no more. */
  function volumeOf(hand) {
    hand.volume = store.part('volume', hand.url) ?? hand.volume;
    return hand.volume;
  }

  /** The goal and the pointer with everything made in it, or nothing while the level is unknown. */
  function drawn(hand) {
    const volume = volumeOf(hand);
    if ((volume?.raw ?? null) === null) return null;
    const goal = (hand.stale ? null : hand.goal?.raw) ?? volume.target ?? volume.raw;
    return counted({ goal, pointer: hand.pointer }, hand.waiting.map((on) => on.does), volume);
  }

  const step = (url = store.shown()) => (url ? drawn(handOf(url))?.goal ?? null : null);

  function changed(hand) {
    for (const fn of [...listeners]) fn(hand.url);
  }

  /** Leave out the gestures that `which` names, each answered with `answer(gesture)`. */
  function settle(hand, which, answer) {
    const gone = hand.waiting.filter(which);
    hand.waiting = hand.waiting.filter((on) => !which(on));
    for (const on of gone) on.settle(answer(on));
    if (hand.waiting.length === 0) clearTimeout(hand.end);
    return gone;
  }

  /** Whether a raise may be done yet that nothing waits for any more. */
  const mayCome = (hand) => Math.max(hand.lost, ...hand.out.map((on) => on.raise)) > hand.taken;

  /** Have a raise taken back that may be done yet though it was given up or let go of: what waits goes
   * behind one gesture, no higher than what is drawn without that raise, under numbers of its own, so that
   * a post under way with the old ones counts for nothing once this is there. */
  function takeBack(hand) {
    const { waiting } = hand;
    const from = waiting.findIndex((on) => on.does.do !== 'most');
    const rest = from < 0 ? [] : waiting.slice(from);
    hand.waiting = waiting.slice(0, waiting.length - rest.length);
    const lower = hand.waiting.some((on) => on.lowers);
    const at = mayCome(hand) ? drawn(hand) : null;
    if (!at) {
      hand.waiting = waiting;
      return;
    }
    hand.waiting = [];
    add(hand, { do: 'most', raw: at.goal }, lower).back = true;
    for (const on of rest) on.n = ++hand.made;
    hand.waiting.push(...rest);
    if (rest.length === 0) wait(hand);
  }

  /** Let go of the raises that `which` names, and say that they are not done. */
  function drop(hand, which) {
    const gone = settle(hand, (on) => mayRaise(on.does) && which(on), () => ({ ok: false, status: 0, error: NO_ANSWER }));
    if (gone.length === 0) return;
    toast(NO_ANSWER);
    takeBack(hand);
    changed(hand);
  }

  /** Say that the raise let go of as the stream was lost is not done, now that svolderd has the gestures up
   * to `taken` and does not go as high. While the stream is lost nobody waits for that word, which is none
   * given here: it is said once no post with that raise is under way. */
  function sayLost(hand, taken) {
    const { unsaid } = hand;
    if (!unsaid) return;
    if (taken === undefined ? store.state() === 'open' || hand.out.some((on) => on.first <= unsaid.n)
      : taken < unsaid.n) return;
    hand.unsaid = null;
    if (taken !== undefined && hand.goal.raw >= unsaid.raw) return;
    toast(NO_ANSWER);
    takeBack(hand);
  }

  /** A raise is not done any more once it is older than `kept` by the clock, which goes on while a
   * computer sleeps and its timers stand still. A pull down is, and raises nothing. */
  function tooOld(hand) {
    const old = (on) => Date.now() - on.at > kept;
    for (const on of hand.waiting) {
      if (old(on) && on.lowers && on.does.do === 'pull') on.does = { do: 'most', raw: on.does.raw };
    }
    drop(hand, old);
  }

  /** Where the gestures up to `taken` that wait take the volume by the goal known, but for the one
   * `missed`. */
  function expected(hand, taken, missed) {
    const all = hand.waiting;
    hand.waiting = all.filter((on) => on.n <= taken && on.n !== missed);
    const at = drawn(hand);
    hand.waiting = all;
    return at?.goal ?? null;
  }

  /** svolderd has the gestures up to `taken`, and could not do the one `missed` names. */
  function confirm(hand, taken, missed) {
    const raw = hand.goal?.raw ?? null;
    hand.taken = Math.max(hand.taken, taken);
    const gone = settle(hand, (on) => on.n <= taken, (on) => (on.n === missed?.n
      ? { ok: false, status: 200, error: missed.text } : { ok: true, status: 200, raw }));
    const at = gone.findLast((on) => on.does.do === 'hold' || on.does.do === 'pull');
    if (at) hand.pointer = pointerAt(at.does.raw, raw);
    if (gone.some((on) => !on.back)) hand.own = raw;
    if (missed && missed.n > hand.told) {
      hand.told = missed.n;
      if (missed.n >= hand.unsaid?.n) hand.unsaid = null;
      toast(missed.text);
    }
    sayLost(hand, taken);
  }

  /** A goal of the device `url` came, from the stream or with an answer that says how far this page's
   * gestures are `taken`. */
  function take(url, goal, taken = 0) {
    const hand = handOf(url);
    const now = hand.goal;
    const older = now && (goal.run === now.run ? goal.n < now.n : hand.over.has(goal.run));
    if (older) {
      confirm(hand, taken);
    } else {
      const mine = goal.hands?.find((on) => on.from === name);
      const has = Math.max(taken, mine?.taken ?? 0);
      const lowered = goal.raw !== null && goal.raw < expected(hand, has, mine?.missed?.n);
      if (now && goal.run !== now.run) {
        hand.over.add(now.run);
        hand.pointer = null;
      }
      hand.goal = goal;
      hand.stale = false;
      if (goal.raw !== hand.own) hand.own = null;
      confirm(hand, has, mine?.missed);
      // Another hand turned it down: that came after a touch up which waits, by all the page knows.
      if (lowered) drop(hand, ({ does }) => does.do === 'level' && does.raw > goal.raw);
      if (hand.waiting.length === 0 || (lowered && hand.waiting.some((on) => on.back))) takeBack(hand);
    }
    hand.refused = false;
    changed(hand);
    pump(hand);
  }

  /** The next post: the gestures from the oldest on, and the run they were made in. Those of another
   * run go after them, for svolderd raises nothing for a run that is not its own. */
  function next({ waiting, goal }) {
    const first = waiting.find((on) => mayRaise(on.does));
    if (!first) return { list: waiting, run: goal?.run };
    const other = waiting.findIndex((on) => mayRaise(on.does) && on.run !== first.run);
    return { list: other < 0 ? waiting : waiting.slice(0, other), run: first.run, first };
  }

  /** The body of a post with the gestures `list`, which were made in `run`. */
  const bodyOf = (list, run) => ({
    from: name, ...(run === undefined ? {} : { run }), gestures: list.map(({ n, does }) => ({ n, ...does })),
  });

  /** As many of `list` as svolderd takes in one post, the oldest first: the rest goes with the next. */
  function fitting(list, run) {
    let room = POST_MAX - JSON.stringify(bodyOf([], run)).length;
    const over = list.findIndex(({ n, does }) => {
      room -= JSON.stringify({ n, ...does }).length + 1;
      return room < 0;
    });
    return over < 0 ? list : list.slice(0, over);
  }

  /** Send what waits, unless it is on its way: at once while fewer than `POSTS` are out, but a drag's steps
   * one post after the other. A page that is `leaving` sends it whatever is out. */
  function pump(hand, leaving = false) {
    tooOld(hand);
    const { list: all, run, first } = next(hand);
    if (all.length === 0 || hand.refused) return;
    const list = fitting(all, run);
    const out = hand.out.filter((on) => !on.late);
    const newest = Math.max(0, ...out.map((on) => on.last));
    const fresh = list.filter((on) => on.n > newest);
    if (!leaving) {
      if (fresh.length === 0) return;
      const drag = fresh.every((on) => on.does.do === 'pull') && out.some((on) => on.drag);
      if (drag || out.length >= POSTS) return;
    }
    // Made before svolderd told its run, and sent once: sent again it might raise a second time.
    if (first && run === undefined && first.n <= hand.sent && first.n > newest) letGo(hand, leaving, !leaving);
    else send(hand, list, run, leaving);
  }

  /** The post `on` ended, or is waited for no more; svolderd `heard` it, or may have. */
  function ended(hand, on, heard) {
    hand.out = hand.out.filter((other) => other !== on);
    if (!heard) hand.lost = Math.max(hand.lost, on.raise);
  }

  async function send(hand, list, run, leaving) {
    clearTimeout(hand.retry);
    // A post nobody waits for any more gives its connection to this one, which has all it had.
    if (hand.out.length >= POSTS) {
      const late = hand.out.find((on) => on.late);
      if (late) {
        ended(hand, late, false);
        late.aborter.abort();
      }
    }
    const mine = {
      first: list[0].n, last: list.at(-1).n, raise: list.findLast((on) => mayRaise(on.does))?.n ?? 0,
      drag: list.at(-1).does.do === 'pull', late: false, aborter: new AbortController(),
    };
    hand.out.push(mine);
    hand.sent = Math.max(hand.sent, mine.last);
    mine.timer = setTimeout(() => {
      mine.late = true;
      pump(hand);
    }, again);
    const answer = await post(`api/v1/devices/${hand.url}/volume/gestures`, bodyOf(list, run),
      leaving ? { keepalive: true } : { signal: mine.aborter.signal });
    clearTimeout(mine.timer);
    const silent = answer.status === 0 || answer.status >= 500 || (answer.status === 200 && !answer.goal);
    ended(hand, mine, !silent);
    if (silent) sayLost(hand);
    if (answer.aborted) return;
    if (answer.status === 200 && answer.goal) {
      hand.failed = 0;
      take(hand.url, answer.goal, answer.taken);
    } else if (silent) {
      hand.failed += 1;
      if (hand.failed === 1) pump(hand);
      else hand.retry = setTimeout(() => pump(hand), again);
    } else refused(hand, mine.last, answer);
  }

  /** svolderd took none of the gestures up to `last`, and will not. */
  async function refused(hand, last, answer) {
    const { url } = hand;
    const words = answer.error || REFUSED;
    const old = answer.status === 404 && !answer.error;
    const raw = step(url);
    const gone = settle(hand, (on) => on.n <= last && !on.back, () => ({ ok: false, ...answer, error: words }));
    if (gone.length === 0) hand.refused = hand.waiting.some((on) => on.n <= last);
    if (gone.length > 0 && !old && answer.status !== 401) {
      toast(words);
      store.refresh(url);
      takeBack(hand);
    }
    changed(hand);
    if (!old) pump(hand);
    if (gone.length === 0 || !old) return;
    // An svolderd from before the gestures: the page is newer than it is. A lower level goes the way it
    // knows, and the page it serves itself does the rest.
    if (raw !== null && raw < volumeOf(hand).raw) await post(`api/v1/devices/${url}/volume`, { raw });
    reload();
  }

  /** Nothing said for so long that svolderd has what waits: it is sent no more. What takes a raise among
   * it back is sent for as long again. */
  function giveUp(hand) {
    const down = hand.waiting.some((on) => on.lowers);
    const up = hand.unsaid || hand.waiting.some((on) => mayRaise(on.does));
    const error = down ? NOT_LOWERED : NO_ANSWER;
    const gone = settle(hand, () => true, () => ({ ok: false, status: 0, error }));
    if (down || up) toast(error);
    hand.unsaid = null;
    if (gone.some((on) => !on.back)) {
      takeBack(hand);
      pump(hand);
    }
    changed(hand);
  }

  /** Give what waits up after `kept`. */
  function wait(hand) {
    clearTimeout(hand.end);
    hand.end = setTimeout(() => giveUp(hand), kept);
  }

  function add(hand, does, down) {
    const on = { n: hand.made + 1, does, at: Date.now(), run: hand.goal?.run, lowers: down };
    on.done = new Promise((resolve) => { on.settle = resolve; });
    hand.made = on.n;
    hand.waiting.push(on);
    return on;
  }

  /** Let go of the volume: what waits is one gesture, no higher than what is drawn. Someone who `sees` the
   * page is told of a raise among it that is not done. */
  function letGo(hand, leaving = false, sees = false) {
    const { waiting } = hand;
    if (waiting.length === 0) return;
    const dropped = () => ({ ok: false, status: 0, dropped: true });
    if (waiting.length > 1 || waiting[0].does.do !== 'most') {
      const at = drawn(hand);
      const down = waiting.some((on) => on.lowers);
      const up = waiting.findLast((on) => mayRaise(on.does));
      const raw = at?.goal ?? Infinity;
      if (sees && up && !(raw <= expected(hand, 0))) hand.unsaid = { n: up.n, raw };
      if (at) {
        hand.waiting = [];
        add(hand, { do: 'most', raw: at.goal }, down);
        for (const on of waiting) on.settle(dropped());
      } else {
        // the level is unknown: steps down stay what they are
        hand.waiting = waiting.filter((on) => !mayRaise(on.does));
        for (const on of waiting) if (mayRaise(on.does)) on.settle(dropped());
      }
      sayLost(hand);
      changed(hand);
    }
    pump(hand, leaving);
  }

  store.on('goal', (goal) => take(goal.device ?? store.shown(), goal));
  store.on('state', (state) => {
    if (state !== 'lost' && state !== 'resting') return;
    for (const hand of hands.values()) letGo(hand, false, state === 'lost');
  });
  // The stream is back, and with it the way to svolderd: nothing waits for what was sent before.
  store.on('opened', () => {
    for (const hand of hands.values()) {
      for (const on of hand.out) on.late = true;
      pump(hand);
    }
  });
  let shown = store.shown();
  store.on('model', () => {
    const before = shown;
    shown = store.shown();
    for (const hand of hands.values()) {
      if (hand.url === before && before !== shown) letGo(hand);
      // The model says where the volume is now, and the goal of before comes again after it.
      hand.stale = true;
    }
  });

  return {
    /** The step drawn for the device `url` (the one shown): the goal with this page's gestures in it;
     * `null` while its volume was never read. */
    step,

    /** Whether the volume of the shown device is at `raw` by this page's own hand. */
    own(raw) {
      const url = store.shown();
      const hand = url ? handOf(url) : null;
      return Boolean(hand) && raw === (hand.waiting.length > 0 ? step(url) : hand.own);
    },

    /** Hear every change of a step drawn, `fn(url)`; returns the way to stop hearing it. */
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * The hand did `does` to the volume of `url`. It is drawn at once and sent as soon as this turn is
     * over, with what else is done in it. Resolves once svolderd has it (`{ ok: true, raw }`, the goal
     * then), or why it was not done; `dropped` is one that was let go of. A raise is not taken while
     * the page has no stream: nobody would see what it does.
     */
    make(url, does) {
      const hand = handOf(url);
      const at = drawn(hand);
      const last = hand.waiting.at(-1);
      if (store.state() !== 'open' && mayRaise(does)
        && !(at && counted(at, [does], hand.volume).goal < at.goal)) {
        toast(NO_ANSWER);
        return Promise.resolve({ ok: false, status: 0, error: NO_ANSWER });
      }
      wait(hand);
      hand.refused = false;
      // The next gesture goes on from what is drawn, and what was let go of is not in that.
      if (hand.unsaid) toast(NO_ANSWER);
      hand.unsaid = null;
      if (hand.waiting.every((on) => on.does.do === 'most')) takeBack(hand);
      const down = lowers(does) || Boolean(at && counted(at, [does], hand.volume).goal < at.goal);
      let done;
      if (does.do === 'pull' && last?.does.do === 'pull' && last.n > hand.sent) {
        // the pointer moved on before its last place was sent
        Object.assign(last, { does, at: Date.now(), lowers: last.lowers || down });
        done = last.done;
      } else ({ done } = add(hand, does, down));
      changed(hand);
      if (!hand.planned) {
        hand.planned = true;
        queueMicrotask(() => {
          hand.planned = false;
          pump(hand);
        });
      }
      return done;
    },

    /** The page is hidden or left: let go of every volume, with posts that outlive the page. */
    leave() {
      for (const hand of hands.values()) letGo(hand, true);
    },
  };
}
