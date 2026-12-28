/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The writes and reads of the Virtual speakers tab: the choice and the switch (`api/v1/host/
// speakers`, the computer's own, held like the crossfeed's until the model has been read after
// the write) and the sets (`api/v1/speakers/catalogue`, `fetch`, `import`, `forget`). The daemon
// is the one process that reaches the sets' sources and keeps them; each call here is one POST.
//
// A choice and the switch are one lane: the fields merge (newest wins) and one request is in flight
// at a time, because choosing a set rebuilds the chain and turning on after it must wait for it.
// `fetch` and `import` answer once, when the daemon has downloaded, checked and converted the set
// (the page gets no progress; a request the caller aborts cancels the job in the daemon).
//
// The set calls answer `{ ok: true, status, ...answer }` or `{ ok: false, status, reason, error }`,
// with `aborted: true` when the caller's `signal` ended the request. `reason` is one of FROM_DAEMON
// or the page's: `too_large` (a 413), `signed_out`, `forbidden` (writes off), `no_answer` and
// `failed`; `error` is the daemon's words, or the page's. Nothing is toasted.

import { createLanes } from './computer-lanes.js';

/** The daemon's reasons of a refused set call. */
const FROM_DAEMON = new Set([
  'busy', 'not_listed', 'unreachable', 'invalid', 'missing', 'stopping', 'internal',
]);

/** What a refusal says when nobody gave words. */
export const NOT_DONE = 'The sets could not be reached.';

/** The speakers' calls, posting with `post`; `held` is the core's pending values and `writes` its
 * `createWrites`; `toast` says a refused choice when no popup listens. */
export function createSpeakersActions({ post, writes, held, toast }) {
  const { send } = writes.reasoned(FROM_DAEMON, NOT_DONE);
  const choice = createLanes({ post, toast, held, writes })
    .mergedLane('speakers', 'api/v1/host/speakers');

  return {
    /** Change the virtual speakers: `fields` is `on` and/or `set` (a fetched set's id). The newest
     * value of each field wins; one request at a time. */
    setSpeakers: (fields) => choice.ask(fields),
    /** The fields asked and not yet answered by the model. */
    speakersAsked: choice.asked,
    /** `fn(words)` hears each refusal of a choice or switch; returns the way to stop. */
    onSpeakersRefusal: choice.onRefusal,
    /** The catalogue's sets and the person's own, with whether each is fetched. */
    speakersCatalogue: (request = {}) => send('api/v1/speakers/catalogue', {}, request.signal),
    /** Download, check and keep the catalogue set `id`; answers after the daemon's work. */
    speakersFetch: (id, request = {}) => send('api/v1/speakers/fetch', { id }, request.signal),
    /** Keep a file as the person's own set: `data` is the file as base64, `room` `with` or `no`. */
    speakersImport: ({ data, label, room }, request = {}) => send('api/v1/speakers/import', {
      data, ...(label ? { label } : {}), ...(room ? { room } : {}),
    }, request.signal),
    /** Remove the set `id` from this machine. */
    speakersForget: (id, request = {}) => send('api/v1/speakers/forget', { id }, request.signal),
    /** The sets' calls refresh the daemon's view through its stream; the held choice is read. */
    resyncSpeakers: () => held.resync(),
  };
}
