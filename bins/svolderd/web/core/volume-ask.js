/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The step a dial asked the computer's volume for, until the computer reads it back. (A device's volume is
// counted by svolderd: volume-hand.js.) `view.asked` is `{ raw, at, read?, seen?, acked?, until?, late?,
// answered? }`, `at` in the ms of the clock the dial gives as `view.now`. Until the computer reports that
// step the ask stands for the reading, for `ASK_MS` at most; once the computer has answered the ask, a
// reading that is not the ask is another hand's and wins. So does the last reading, `LATE_MS` after the
// answer (`until`), where it came before the answer and none came since (`late`). A raise goes by the
// lower of the two as soon as the computer has read the step asked and is elsewhere, answered or not.
//
// Pure rules (`shownRaw`, `baseOf`), the two steps that mark an ask (`noteReading`, `ackAsk`), and the
// asker (`createVolumeAsker`) that holds them together with the timer that ends a stale ask.

/** How long a step asked for stays the one shown while it has not been read back (ms). */
export const ASK_MS = 3000;

/** How long after a write's answer a reading may still say a level from before that write (ms). */
export const LATE_MS = 500;

/** Whether the last reading still says a level from before the ask though none is on its way any more. */
const outlasted = (asked, now) => Boolean(asked.late && !asked.answered && now >= asked.until);

/** Whether the reading wins over the step asked: it is another hand's, or `outlasted` the ask. */
const over = (asked, now) => Boolean(asked.answered || outlasted(asked, now));

/** The step the volume stands at while the computer reads `raw` (or `null`): the step asked for, while it
 * is not read back and was not asked too long ago, else the reading. `view` is `{ asked, now }`. */
export function shownRaw(raw, { asked, now }) {
  if (!asked || raw === null || raw === asked.raw) return raw;
  return now - asked.at >= ASK_MS || over(asked, now) ? raw : asked.raw;
}

/** The step a change by `delta` starts from: a raise from the step asked while it is the one shown, else
 * from the reading; a lowering from the lower of the two. Once the computer has read the step asked, or
 * has answered it, a raise starts no higher than the reading: that may be another hand's. */
export function baseOf(raw, view, delta) {
  const asked = view.asked && shownRaw(raw, view) === view.asked.raw ? view.asked : null;
  if (!asked) return raw;
  return delta < 0 || asked.seen || over(asked, view.now) ? Math.min(asked.raw, raw) : asked.raw;
}

/**
 * The computer read `raw` while `view.asked` stands. After the answer of the write (`acked`) the reading
 * answers the ask, and the call says so (`true`: the dial is shown again). Before it the reading is kept
 * for `ackAsk`, because the two can come in either order: `read` is the last one, `seen` latches that the
 * step asked was read.
 */
export function noteReading({ asked }, raw) {
  if (!asked || raw === undefined) return false;
  if (!asked.acked) {
    asked.read = raw;
    if (raw === asked.raw) asked.seen = true;
    return false;
  }
  if (asked.answered) return false;
  asked.answered = true;
  return true;
}

/** The write of `asked` was answered at `now`: it is `acked`, and `answered` when the step asked had been
 * read before (`true`: the dial is shown again). Another reading that came first may be from before the
 * write (`late`). */
export function ackAsk(asked, now) {
  asked.acked = true;
  asked.until = now + LATE_MS;
  if (asked.seen) asked.answered = true;
  else if (asked.read !== undefined) asked.late = true;
  return Boolean(asked.seen);
}

/**
 * The asker of a dial. `volume()` is `{ raw, lo, hi }` (nothing is asked while `raw` is `null`);
 * `write(step, how)` posts the step and resolves with the core's answer, `how` being `{ from }`, the
 * step it was counted from, for a move by so many steps and absent for a level; `show()` draws the ask; `now()` is the
 * clock of `view.asked.at`; `signal` ends the wait for an answer. The asker writes nothing into `view` but
 * `view.asked`. Returns `{ ask(raw), nudge(delta), base(delta) }`.
 *
 * An ask is skipped only when it cannot change where the computer ends up: nothing is in flight unanswered
 * and the step is the reading, or the step is the ask in flight while that is fresh. An ask queued behind
 * a run waits for that run's answer, which is its last write's: the ask stands for the step that write
 * sent.
 */
export function createVolumeAsker({
  view, signal, volume, write, show, now,
}) {
  let timer = null;
  /** End the ask once it is stale: after `ASK_MS`, or after `LATE_MS` where the last reading outlasted it. */
  function arm(wait = ASK_MS) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { asked } = view;
      if (!asked) return;
      const left = ASK_MS - (now() - asked.at);
      if (left > 0 && !outlasted(asked, now())) {
        arm(left);
        return;
      }
      view.asked = null;
      show();
    }, wait + 50);
  }

  async function send(step, how) {
    const mine = view.asked;
    let answer = await write(step, ...how);
    // queued behind a run: the answer is that run's
    if (answer.queued) answer = await answer.run;
    if (signal.aborted || !answer || view.asked !== mine) return;
    // Refused, or not sent at all: there is nothing to wait for, and no raise goes on from it.
    if (!answer.ok) {
      view.asked = null;
      show();
      return;
    }
    // the newer step queued behind this one
    if (typeof answer.sent === 'number' && answer.sent !== mine.raw) {
      const { read } = mine;
      view.asked = {
        raw: answer.sent, at: now(), read, seen: read === answer.sent,
      };
      show();
    }
    if (ackAsk(view.asked, now())) show();
    else arm(LATE_MS);
  }

  /** Ask for step `raw`: rounded, held to the range, shown at once, and sent; `how` is `write`'s. */
  function ask(raw, ...how) {
    const v = volume();
    if (v.raw === null) return;
    const step = Math.min(v.hi, Math.max(v.lo, Math.round(raw)));
    const at = now();
    const last = view.asked;
    // A step below the one written is sent also right after the answer, when the reading that says it may
    // be from before that write; so is one below the reading once anything was heard since the ask.
    const flying = last && (!last.answered || (at < last.until && step < last.raw));
    const heard = last && (last.acked || last.read !== undefined);
    const fresh = last && last.raw === step && at - last.at < ASK_MS
      && (!(over(last, at) || last.seen) || v.raw === step) && !(heard && step < v.raw);
    // A step down at the low end is asked however it looks here: the computer may be louder.
    const floored = step === v.lo && how[0]?.from > step;
    if (!floored && (fresh || (!flying && step === v.raw))) return;
    view.asked = { raw: step, at };
    arm();
    show();
    send(step, how).catch(() => {});
  }

  /** The step a change by `delta` starts from (`baseOf`), on the asker's clock. */
  const base = (delta) => baseOf(volume().raw, { asked: view.asked, now: now() }, delta);

  /** Ask for the step `delta` from the base, as a move by `delta`: a lowering names all of it, a
   * raise the end of the range cut short only what is left of it. */
  function nudge(delta) {
    const v = volume();
    if (v.raw === null) return;
    const at = base(delta);
    const step = Math.min(v.hi, Math.max(v.lo, Math.round(at + delta)));
    ask(step, { from: delta < 0 ? step - delta : at });
  }

  return { ask, nudge, base };
}
