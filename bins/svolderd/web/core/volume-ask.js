/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The step a page asked the volume for, as every theme keeps it: `view.asked` is
// `{ raw, at, before?, read?, seen?, climbs?, acked?, until?, late?, answered? }` while the page's own
// ask waits for the device to read it back (`at` in the ms of the clock the theme gives as `view.now`).
// Until the device reports that step the ask stands for the reading, for `ASK_MS` at most, or for as
// long as the device climbs to it (`climbs`, by the last reading); once the
// device has answered the ask, a reading that is not the ask (and is no glide up to a target) is
// another hand's and wins. A raise goes by the lower of the two as soon as the device has read the
// step asked and is elsewhere, answered or not.
//
// The stream says each level in its order, but may say it after the answer to a later write. So the
// ask knows the levels the device was at `before` it by the page's own steps, from the last reading
// on: a reading of one of those, in their order, is that step read late, and the ask stands. It
// could be another hand's as well; `LATE_MS` after the answer (`until`) no reading of the page's own
// is still on its way, and the reading wins.
//
// Pure rules (`shownRaw`, `baseOf`), the two steps that mark an ask (`noteReading`, `ackAsk`), one
// timer (`askExpiry`) that ends a stale ask, and the asker (`createVolumeAsker`) that holds them
// together for every theme: the cap clamp, the "same ask" test, the landed fold.

/** How long a step asked for stays the one shown while the device has not reported it (ms). */
export const ASK_MS = 3000;

/** How long after a write's answer the stream may still say a level from before that write (ms). */
export const LATE_MS = 500;

/** How many steps the ask of a held raise may be ahead of where a device that walks its volume stands. */
export const HELD_AHEAD = 2;

/** Whether the device is climbing to a step above where it is (a glide). */
export const gliding = (volume) => volume.target !== null && volume.target !== undefined
  && volume.target > (volume.raw ?? 0);

/** The step a reading heads for: the target of a climb, or the step a device that takes its time is on
 * its way to, up or down; else the level. */
const heading = ({ raw, target }) => target ?? raw;

/**
 * Whether a raise to `raw` may be a climb the page has not read yet: the daemon paces one above three
 * quarters of the range. So may one on a volume whose range is not known.
 */
export const mayClimb = ({ lo, hi }, raw) => !(raw <= lo + 0.75 * (hi - lo));

/** Whether the device is on its way to the step `raw`. */
const climbsTo = (volume, raw) => volume.target === raw && volume.raw !== raw;

/** Whether the last reading still says a level from before the ask though none is on its way any more. */
const outlasted = (asked, now) => Boolean(asked.late && !asked.answered && now >= asked.until);

/** Whether the reading wins over the step asked: it is another hand's, or `outlasted` the ask. */
const over = (asked, now) => Boolean(asked.answered || outlasted(asked, now));

/**
 * The step the volume stands at: the step asked for while it is not yet the one the device reports
 * and was not asked too long ago (or the device climbs to it), else the one the device reports (or
 * `null`). `view` is
 * `{ asked, now }`.
 */
export function shownRaw(volume, view) {
  const asked = view.asked;
  if (!asked || volume.raw === null || volume.raw === undefined) return volume.raw ?? null;
  if (volume.raw === asked.raw) return volume.raw;
  if (view.now - asked.at >= ASK_MS && !climbsTo(volume, asked.raw)) return volume.raw;
  if (over(asked, view.now) && !gliding(volume) && !climbsTo(volume, asked.raw)) return volume.raw;
  return asked.raw;
}

/**
 * The step a change by `delta` starts from: a raise from the step asked while it is the one shown
 * (else from the climb's target, else the level), a lowering from the lower of that step and the
 * level (a lower step ends a climb where the device is), or from the step asked where the reading is
 * from before it by the page's own steps and no climb can be on. Once the device has been at the step
 * asked (`seen`) or has answered it, a raise starts no higher than where the device is or climbs to:
 * what it reads since may be another hand's.
 */
export function baseOf(volume, view, delta) {
  const asked = view.asked && shownRaw(volume, view) === view.asked.raw ? view.asked : null;
  const device = heading(volume);
  if (delta < 0) {
    const own = device === volume.raw && asked?.before?.includes(volume.raw);
    if (own && !mayClimb(volume, asked.raw)) return asked.raw;
    return Math.min(asked?.raw ?? volume.raw, volume.raw);
  }
  if (asked === null) return device;
  return asked.seen || over(asked, view.now) ? Math.min(asked.raw, device) : asked.raw;
}

/**
 * A reading of the volume (`raw`, and the climb's `target`) arrived while `view.asked` stands. Once
 * the device has answered the write (`acked`) the reading answers the ask (`answered`), or is one
 * from before it (`late`), and the call says so (`true`: the section is shown again). Before that the
 * reading is kept for `ackAsk`, because the write's answer and the stream's reading can come in
 * either order: `read` is the last one, `seen` latches that the device read the step asked (a later
 * reading before the answer is then another hand's). What the device was at before this reading is
 * not read again; after the step asked, or another hand's, none of the page's steps `before` is.
 */
export function noteReading(view, raw, target) {
  const asked = view.asked;
  if (!asked || raw === undefined) return false;
  const read = heading({ raw, target });
  const before = asked.before ?? [];
  const own = before.indexOf(read);
  asked.before = own < 0 ? [] : before.slice(own);
  asked.climbs = climbsTo({ raw, target }, asked.raw);
  if (!asked.acked) {
    asked.read = read;
    if (own < 0 && read === asked.raw) asked.seen = true;
    return false;
  }
  if (asked.answered) return false;
  if (own < 0) asked.answered = true;
  else asked.late = true;
  return true;
}

/**
 * The device answered the write of `asked` (the object `view.asked` held at the send) at `now`: marks
 * it `acked`, and `answered` when the device had read the step asked before the answer came. Any other
 * reading that came first may be from before the write (`late`). Says whether it answered the ask
 * (`true`: the section is shown again).
 */
export function ackAsk(view, asked, now) {
  asked.acked = true;
  asked.until = now + LATE_MS;
  if (asked.seen) asked.answered = true;
  else if (asked.read !== undefined) asked.late = true;
  return Boolean(asked.seen);
}

/**
 * The timer that ends a stale ask: `arm()` (after an ask) calls `redraw()` once `ASK_MS` have
 * passed since `view.asked` was made, and the device climbs to it no more, having cleared it, so the
 * section shows the reading;
 * `arm(LATE_MS)` (after its answer) does so then already, when the last reading is still one from
 * before the ask. `now()` is the clock of `view.asked.at`. `clear()` stops it; so does `signal`.
 */
export function askExpiry({ view, now, redraw, signal }) {
  let timer = null;
  const clear = () => clearTimeout(timer);
  signal.addEventListener('abort', clear, { once: true });
  function arm(wait = ASK_MS) {
    clear();
    timer = setTimeout(() => {
      const { asked } = view;
      if (!asked) return;
      const left = ASK_MS - (now() - asked.at);
      if (asked.climbs || (left > 0 && !outlasted(asked, now()))) {
        arm(left > 0 ? left : LATE_MS);
        return;
      }
      view.asked = null;
      redraw();
    }, wait + 50);
  }
  return {
    arm,
    clear,
  };
}

/**
 * The volume ask every theme shares. `volume()` is the reading `{ raw, target, hi, lo, cap,
 * walk_step_ms? }` or `null` (nothing is asked then); `inert()` says the viewer may not write: `refuse(step, device)`
 * then makes the core say so and nothing is shown or sent. `write(step, device, from)` posts the
 * step and resolves with the core's answer; `show()` draws the ask (optional); `expiry` is an
 * `askExpiry` (optional); `shown()` names the device an ask goes to when the call names none
 * (optional); `now()` is the clock of `view.asked.at`; `signal` ends the wait for an answer; `counted`
 * is false where the write does not take `from`: nothing then holds a press to itself from where the
 * volume is, so no reading is taken for a late one of the page's own. The asker never writes into
 * `view` but `view.asked`.
 * Returns `{ ask(raw, device, from), nudge(delta, device, held), base(v, delta) }`.
 *
 * `from` is the step a change by steps was counted from (`baseOf`: the step asked, a climb's target or
 * the reading), so `step - from` is the press and no more. The daemon goes that far at most from where
 * the device is, or from the climb's target while its climb is on, and refuses while it has not read
 * the device. A level asked for as such names none.
 *
 * An ask is skipped only when it cannot change where the device ends up: nothing is in flight
 * unanswered and the step is the device's level, or the step is the ask in flight while that is
 * fresh (no flood). A lost ask older than `ASK_MS` is sent again, as is one whose step the device
 * has read and left, or stands above once a reading or the answer came, and a step that differs from the one in flight is always sent (it queues
 * behind it, newest wins). An ask queued behind a run, this asker's or another's, waits for that
 * run's answer, which is its last write's: the ask stands for the step that write sent. A write the
 * core dropped ends its ask.
 * `grip` asks for the step a pointer takes hold of, or has `moved` to; where that asks nothing, the
 * level being that step, the core is told so with `hold`, once while the pointer stays on it, for
 * the drag's next steps to be judged from there.
 * The step is held to the range and the cap here; the core's `setVolume` clamps again, as the last
 * guard before the daemon, which enforces the rule.
 */
export function createVolumeAsker({
  view, signal, volume, inert, refuse, write, hold = () => {}, show = () => {}, expiry = null, now,
  shown = () => undefined, counted = true,
}) {
  async function send(step, device, from) {
    const mine = view.asked;
    let answer = await write(step, device, from);
    // queued behind a run: the answer is that run's
    if (answer.queued) answer = await answer.run;
    if (signal.aborted || !mine || !answer || view.asked !== mine) return;
    // Refused, or not sent at all: there is nothing to wait for, and no raise goes on from it.
    if (!answer.ok) {
      view.asked = null;
      show();
      return;
    }
    // The write may land on another step than asked: the one the daemon chose (the quietest, under
    // a cap below every step; for a press, one counted from where the device was) or climbs to, or
    // the newer one another asker queued behind this.
    const landed = answer.landed?.raw ?? answer.climbing?.target ?? answer.sent;
    if (typeof landed === 'number' && landed !== mine.raw) {
      const { read, before } = mine;
      view.asked = {
        raw: landed, at: now(), read, before, seen: read === landed && !before?.includes(read),
      };
      show();
    }
    // The device has the step: a reading that comes after this, differs from it and is not one from
    // before it is another hand's (`answered`, set by that reading, or at once by one that came first).
    if (ackAsk(view, view.asked, now())) show();
    else expiry?.arm(LATE_MS);
  }

  /** Ask for step `raw`: rounded, held to the range and the cap, shown at once, and sent. The step
   * where it is skipped. */
  function ask(raw, device = shown(), from = undefined) {
    const v = volume();
    if (!v || v.raw === null || v.raw === undefined) return null;
    let step = Math.min(v.hi, Math.max(v.lo, Math.round(raw)));
    if (v.cap !== null && v.cap !== undefined && step > v.cap) step = v.cap;
    if (inert()) {
      refuse(step, device);
      return null;
    }
    const at = now();
    const last = view.asked;
    // Skipped only when it cannot change where the device ends up: nothing is in flight unanswered
    // and the step is the level (a level on its way is none), or the step is the ask in flight while that
    // is fresh. Anything else is sent, so a press behind a stale raise still lands, and so is a step
    // below what the device reads once anything was heard since the ask: that reading may be another
    // hand's, and a lowering sent twice does no harm. So may a level read right after an answer be
    // from before that write: a step below the one written is sent.
    const flying = last && (!last.answered || (at < last.until && step < last.raw));
    const heard = last && (last.acked || last.read !== undefined);
    const fresh = last && last.raw === step && at - last.at < ASK_MS
      && (!(over(last, at) || last.seen) || v.raw === step) && !(heard && step < v.raw);
    if (fresh || (!flying && step === v.raw && heading(v) === v.raw)) return step;
    // what a late reading may still say: the steps before this one, or where the reading is
    let before = counted ? [heading(v)] : [];
    if (counted && last && at - last.at < ASK_MS && !over(last, at)) {
      before = last.raw === step ? last.before : [...(last.before ?? []), last.raw];
    }
    view.asked = { raw: step, at, before };
    expiry?.arm();
    show();
    send(step, device, from).catch(() => {});
    return null;
  }

  // The step the core knows the pointer of the drag at.
  let known = null;
  /** A pointer takes hold of the level at step `raw`, for a drag, or has `moved` to it. */
  function grip(raw, device = shown(), moved = false) {
    const skipped = ask(raw, device);
    if (skipped !== null && !(moved && skipped === known)) hold(skipped, device);
    known = skipped ?? view.asked?.raw;
  }

  /** The step a change by `delta` starts from (`baseOf`), on the asker's clock. The theme's view is
   * only read: its `now` may be a getter. */
  function base(v, delta) {
    return baseOf(v, { asked: view.asked, now: now() }, delta);
  }

  /** Ask for the step `delta` from the base, which it names. `held` is true for a press that a button or
   * a key kept down repeats. Where the device walks to a level step by step (`walk_step_ms`), a held
   * raise asks nothing while what was asked is `HELD_AHEAD` steps or more above where the device stands,
   * so the volume stops soon after the hand lets go; what was asked stands. What was asked is the base
   * (`baseOf`): the page's own ask while it is the step shown, `ASK_MS` from the press or for as long as
   * the device is on its way to it; after that the step the last reading says the device is on its way to,
   * whoever asked for it, or the reading itself. */
  function nudge(delta, device = shown(), held = false) {
    const v = volume();
    if (!v || v.raw === null || v.raw === undefined) return;
    const from = base(v, delta);
    if (held && v.walk_step_ms > 0 && delta > 0 && from - v.raw >= HELD_AHEAD) return;
    ask(from + delta, device, from);
  }

  return { ask, grip, nudge, base };
}
