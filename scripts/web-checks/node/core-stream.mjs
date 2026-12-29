/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for core/stream.js, the page's one event stream: its address, the reopen after an
// error, the session question, the rest of a hidden page and the wait after it, a device switched
// while it rests, and a device no longer followed. A fake EventSource, a fake clock and a fake
// watch of the page's visibility stand in for the browser. Run: node core-stream.mjs
import assert from 'node:assert/strict';
import { createActions } from '../../../bins/svolderd/web/core/actions.js';
import { createStore } from '../../../bins/svolderd/web/core/store.js';
import {
  REOPEN_MS, WAIT_MS, createStream, streamUrl,
} from '../../../bins/svolderd/web/core/stream.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const flush = () => new Promise((resolve) => setImmediate(resolve));

// A clock that moves when the test says.
let now = 0;
let seq = 0;
let timers = [];
globalThis.setTimeout = (fn, ms) => { seq++; timers.push({ id: seq, at: now + ms, fn }); return seq; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const advance = (ms) => {
  const end = now + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((t) => t !== due);
    now = due.at;
    due.fn();
  }
  now = end;
};

class FakeSource {
  static all = [];

  constructor(url) {
    this.url = url;
    this.closed = false;
    this.listeners = {};
    FakeSource.all.push(this);
  }

  addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }

  close() { this.closed = true; }

  // A closed source still dispatches, as a browser's can with an event already queued: what the
  // stream does with it is the stream's to guard.
  send(name, data) {
    const event = { data: data === undefined ? undefined : JSON.stringify(data) };
    for (const fn of this.listeners[name] ?? []) fn(event);
  }
}

const volume = (raw) => ({ key: 'volume', lo: 0, hi: 100, raw, text: `${raw}`, target: null });
const dac = (over = {}) => ({
  name: 'Gungnir 2', url: 'Gungnir%202', volume: volume(40), controls: [], meters: null, ...over,
});
const amp = () => ({
  name: 'Amp', url: 'Amp', volume: null, controls: [], meters: { live: true, meters: [] },
  tone: null,
});
const pageOf = (shown, device, over = {}) => ({
  v: 1, viewer: { guest: false, writes: true }, fleet: { devices: [], hops: [] }, shown, device,
  followed: {}, card: null, host: null, strip: null, ...over,
});

// A stream over a store, with a visibility watch the test drives and spies for the page's exits.
function rig({ page = pageOf('Gungnir%202', dac()), needs = ['meters', 'host'], session,
  visible = 'visible', read = () => ({}), sessionFetch } = {}) {
  FakeSource.all = [];
  timers = [];
  const store = createStore(page, {
    fetch: async (path) => ({ status: 200, json: async () => read(path) }),
  });
  const actions = createActions({
    store,
    post: async () => ({ status: 200 }),
    toast() {},
    history: { pushState() {} },
    location: { assign() {} },
  });
  const exits = { out: 0, reload: 0 };
  const classes = new Set();
  const lost = [];
  const doc = {
    visibilityState: visible,
    body: {
      classList: {
        toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
        contains: (name) => classes.has(name),
      },
    },
    dispatchEvent: (event) => lost.push(event.detail),
  };
  let watcher = null;
  const watching = { stops: 0 };
  const stream = createStream({
    store,
    EventSource: FakeSource,
    fetch: sessionFetch ?? (async () => ({
      json: async () => session ?? { signed_in: true, guest: false },
    })),
    watchVisible: (options) => {
      watcher = options;
      return { stop() { watching.stops++; }, observe() {} };
    },
    signedOut: () => { exits.out++; },
    reload: () => { exits.reload++; },
    show: (url) => actions.showDevice(url, { push: false }),
    doc,
  });
  stream.want('theme', { needs });
  // A real watch says it is on show at once when the page is.
  if (visible === 'visible') watcher.onShow();
  return { store, stream, actions, exits, classes, lost, watching, watcher: () => watcher, source: () => FakeSource.all.at(-1) };
}

await ok('the_url_says_the_device_its_needs_and_follows', () => {
  assert.equal(
    streamUrl({ device: 'Gungnir%202', needs: ['meters', 'host'], follow: ['Amp'] }),
    'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp',
  );
  assert.equal(streamUrl({ device: 'A', needs: [], follow: ['B%201', 'C'] }),
    'api/v1/events?device=A&follow=B%201,C');
  assert.equal(streamUrl({ device: null, needs: ['host'], follow: [] }),
    'api/v1/events?needs=host');
  assert.equal(streamUrl({}), 'api/v1/events');
  const { stream, source } = rig();
  stream.follow(['Amp']);
  stream.open();
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp');
});

await ok('an_error_marks_lost_closes_and_reopens_after_2000_ms', async () => {
  assert.equal(REOPEN_MS, 2000);
  const { store, stream, source, classes, lost } = rig();
  stream.open();
  const first = source();
  first.send('open');
  assert.equal(store.state(), 'open');
  first.send('error');
  await flush();
  assert.equal(store.state(), 'lost');
  assert.equal(first.closed, true, 'never left to the browser\'s own retry');
  assert.equal(classes.has('lost'), true);
  assert.deepEqual(lost, [true]);
  advance(REOPEN_MS - 1);
  assert.equal(FakeSource.all.length, 1, 'not yet');
  advance(1);
  assert.equal(FakeSource.all.length, 2, 'the reopen');
  assert.equal(source().closed, false);
  source().send('open');
  assert.equal(store.state(), 'open');
  assert.equal(classes.has('lost'), false);
  assert.deepEqual(lost, [true, false]);
});

await ok('a_stream_gone_silent_is_lost_and_asked_for_again_and_a_quiet_one_is_not', async () => {
  const asked = [];
  const { store, stream, source, watcher } = rig({
    // a network that swallows everything: no answer until the question gives up by itself
    sessionFetch: (path, options) => { asked.push(options.signal); return new Promise(() => {}); },
  });
  stream.open();
  const first = source();
  first.send('open');
  // ten minutes in which nothing happens but the daemon's word that it is there
  for (let i = 0; i < 120; i++) {
    advance(5000);
    first.send('alive', {});
  }
  assert.equal(store.state(), 'open');
  assert.equal(FakeSource.all.length, 1);
  advance(10_000);
  assert.equal(store.state(), 'open', 'a short silence');
  advance(5000);
  assert.equal(store.state(), 'lost');
  assert.equal(first.closed, true);
  // the attempts of an hour neither open nor fail: one in 17 s, and no question left hanging
  advance(3_600_000);
  assert.ok(FakeSource.all.length > 200 && FakeSource.all.length < 215, `${FakeSource.all.length} in an hour`);
  assert.ok(asked.every((signal) => signal instanceof AbortSignal), 'each question gives up by itself');
  source().send('open');
  assert.equal(store.state(), 'open', 'the network is back');
  // a page at rest listens to nothing and loses nothing
  const { length } = FakeSource.all;
  watcher().onHide();
  advance(3_600_000);
  assert.equal(store.state(), 'resting');
  assert.equal(FakeSource.all.length, length);
});

await ok('a_stream_that_opens_tells_the_store_even_when_the_link_was_not_lost', async () => {
  const { store, stream, source } = rig();
  const opened = [];
  store.on('opened', () => opened.push(source().url));
  stream.open();
  source().send('open');
  assert.equal(store.state(), 'open', 'nothing was lost');
  assert.equal(opened.length, 1, 'a theme forgets what it last read at every open');
});

await ok('a_session_that_ended_signs_out_and_one_turned_guest_reloads', async () => {
  const ended = rig({ session: { signed_in: false, guest: false } });
  ended.stream.open();
  ended.source().send('error');
  await flush();
  assert.deepEqual(ended.exits, { out: 1, reload: 0 });
  const turned = rig({ session: { signed_in: false, guest: true } });
  turned.stream.open();
  turned.source().send('error');
  await flush();
  assert.deepEqual(turned.exits, { out: 0, reload: 1 }, 'a signed-in page is now a guest\'s');
  const guest = rig({
    page: pageOf('Gungnir%202', dac(), { viewer: { guest: true, writes: false } }),
    session: { signed_in: false, guest: true },
  });
  guest.stream.open();
  guest.source().send('error');
  await flush();
  assert.deepEqual(guest.exits, { out: 0, reload: 0 }, 'a guest stays a guest');
  const fine = rig();
  fine.stream.open();
  fine.source().send('error');
  await flush();
  assert.deepEqual(fine.exits, { out: 0, reload: 0 });
});

await ok('a_page_hidden_past_the_grace_rests_and_waits_on_waking', () => {
  const { store, stream, source, watcher, classes } = rig();
  stream.open();
  const awake = source();
  awake.send('open');
  watcher().onHide();
  assert.equal(awake.closed, true);
  assert.equal(store.state(), 'resting');
  assert.equal(classes.has('lost'), false, 'a rest is not a lost link');
  watcher().onShow();
  const woken = source();
  assert.notEqual(woken, awake);
  assert.equal(store.state(), 'waiting');
  assert.equal(classes.has('lost'), true, 'dimmed as a lost link is');
  assert.equal(classes.has('waking'), true, 'but it says it is waking');
  woken.send('model', pageOf('Gungnir%202', dac()));
  assert.equal(store.state(), 'waiting', 'a screen with something to read waits for it');
  woken.send('volume', { device: 'Gungnir%202', raw: 41 });
  assert.equal(store.state(), 'open');
  assert.equal(classes.has('lost') || classes.has('waking'), false);
  assert.equal(store.part('volume').raw, 41);
});

await ok('the_wait_ends_by_itself_after_5000_ms', () => {
  assert.equal(WAIT_MS, 5000);
  const { store, stream, watcher } = rig();
  stream.open();
  watcher().onHide();
  watcher().onShow();
  assert.equal(store.state(), 'waiting');
  advance(WAIT_MS - 1);
  assert.equal(store.state(), 'waiting');
  advance(1);
  assert.equal(store.state(), 'open');
});

await ok('a_screen_with_nothing_to_read_is_ready_at_its_model', () => {
  const nothing = { ...dac(), volume: null, controls: [], meters: null };
  const { store, stream, source, watcher } = rig({ page: pageOf('Gungnir%202', nothing) });
  stream.open();
  watcher().onHide();
  watcher().onShow();
  assert.equal(store.state(), 'waiting');
  source().send('model', pageOf('Gungnir%202', nothing));
  assert.equal(store.state(), 'open');
  // An amp's meters count as something to read only for a page that asked for them.
  const meterless = rig({ page: pageOf('Amp', amp()), needs: ['host'] });
  meterless.stream.open();
  meterless.watcher().onHide();
  meterless.watcher().onShow();
  meterless.source().send('model', pageOf('Amp', amp()));
  assert.equal(meterless.store.state(), 'open');
  const metered = rig({ page: pageOf('Amp', amp()) });
  metered.stream.open();
  metered.watcher().onHide();
  metered.watcher().onShow();
  metered.source().send('model', pageOf('Amp', amp()));
  assert.equal(metered.store.state(), 'waiting');
  metered.source().send('meters', { device: 'Amp', live: true, meters: [] });
  assert.equal(metered.store.state(), 'open');
});

await ok('a_switch_while_resting_opens_the_new_device_on_wake', async () => {
  const { store, stream, actions, source, watcher } = rig({
    read: () => ({ device: amp(), strip: null }),
  });
  stream.open();
  watcher().onHide();
  const before = FakeSource.all.length;
  assert.equal((await actions.showDevice('Amp')).ok, true);
  assert.equal(store.shown(), 'Amp');
  assert.equal(FakeSource.all.length, before, 'a resting page opens nothing');
  watcher().onShow();
  assert.equal(FakeSource.all.length, before + 1, 'one stream on waking');
  assert.equal(source().url, 'api/v1/events?device=Amp&needs=meters,host');
  assert.equal(FakeSource.all.filter((s) => !s.closed).length, 1);
  assert.equal(store.state(), 'waiting');
  source().send('meters', { device: 'Amp', live: true, meters: [{ key: 'l' }] });
  assert.equal(store.state(), 'open', 'the wait ends on the new device\'s first reading');
});

await ok('a_switch_while_waking_waits_for_the_new_devices_first_reading', async () => {
  const { store, stream, actions, source, watcher } = rig({
    read: () => ({ device: amp(), strip: null }),
  });
  stream.open();
  watcher().onHide();
  watcher().onShow();
  const woken = source();
  advance(3000);
  assert.equal(store.state(), 'waiting');
  await actions.showDevice('Amp');
  assert.equal(woken.closed, true);
  assert.equal(source().url, 'api/v1/events?device=Amp&needs=meters,host');
  assert.equal(store.state(), 'waiting', 'the switch does not end the wait');
  advance(WAIT_MS - 1);
  assert.equal(store.state(), 'waiting', 'and the 5 s start again with the new stream');
  woken.send('volume', { device: 'Gungnir%202', raw: 50 });
  assert.equal(store.state(), 'waiting', 'a reading of the device left is not the new one\'s');
  source().send('meters', { device: 'Amp', live: true, meters: [{ key: 'l' }] });
  assert.equal(store.state(), 'open');
  // Following another device while waking keeps waiting too.
  stream.open();
  watcher().onHide();
  watcher().onShow();
  assert.equal(store.state(), 'waiting');
  const before = source();
  stream.follow(['Other']);
  assert.notEqual(source(), before);
  assert.equal(store.state(), 'waiting');
  advance(WAIT_MS);
  assert.equal(store.state(), 'open');
});

await ok('a_switch_while_lost_opens_on_the_new_device_at_the_reopen', async () => {
  const { store, stream, source } = rig();
  stream.open();
  const first = source();
  first.send('error');
  await flush();
  assert.equal(store.state(), 'lost');
  store.replace(pageOf('Amp', amp()));
  stream.follow(['Other']);
  assert.equal(FakeSource.all.length, 1, 'nothing opens before the reopen');
  advance(REOPEN_MS - 1);
  assert.equal(FakeSource.all.length, 1);
  advance(1);
  assert.equal(FakeSource.all.length, 2);
  assert.equal(source().url, 'api/v1/events?device=Amp&needs=meters,host&follow=Other');
  first.send('volume', { device: 'Gungnir%202', raw: 5 });
  assert.equal(store.device('Gungnir%202'), null, 'the stream that failed carries nothing more');
});

await ok('a_switch_on_a_live_stream_reopens_it_on_the_new_device_only', () => {
  const { store, stream, source } = rig();
  stream.open();
  const old = source();
  store.replace(pageOf('Gungnir%202', dac({ volume: volume(9) })));
  assert.equal(source(), old, 'the stream\'s own model is not a switch');
  store.replace(pageOf('Amp', amp()));
  assert.equal(old.closed, true);
  assert.equal(source().url, 'api/v1/events?device=Amp&needs=meters,host');
  old.send('volume', { device: 'Gungnir%202', raw: 99 });
  assert.equal(store.device('Gungnir%202'), null);
  assert.equal(store.part('volume'), null, 'no event of the old stream paints the new screen');
});

await ok('an_event_for_a_device_no_longer_followed_is_dropped', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp() } });
  const { store, stream, source } = rig({ page });
  stream.follow(['Amp']);
  stream.open();
  const first = source();
  first.send('part', { device: 'Amp', name: 'power', data: { on: true } });
  assert.deepEqual(store.part('power', 'Amp'), { on: true });
  const parts = [];
  store.on('part', (p) => parts.push(p));
  stream.follow([]);
  assert.deepEqual(stream.followed(), []);
  assert.equal(first.closed, true, 'a new address, a new stream');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host');
  first.send('part', { device: 'Amp', name: 'power', data: { on: false } });
  source().send('part', { device: 'Amp', name: 'power', data: { on: false } });
  source().send('meters', { device: 'Amp', live: false, meters: [] });
  assert.equal(parts.length, 0);
  assert.equal(store.part('power', 'Amp'), null);
});

await ok('where_the_volume_goes_is_told_on_for_the_devices_the_stream_follows', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp() } });
  const { store, stream, source } = rig({ page });
  stream.follow(['Amp']);
  stream.open();
  const heard = [];
  store.on('goal', (goal) => heard.push(goal));
  const goals = ['Gungnir%202', 'Amp', 'Other'].map((device) => ({ device, raw: 40, n: 1, run: 'r', hands: [] }));
  for (const goal of goals) source().send('goal', goal);
  assert.deepEqual(heard, goals.slice(0, 2));
});

await ok('the_first_device_that_appears_on_the_no_device_page_is_taken_up', async () => {
  const page = pageOf(null, null, { card: { kind: 'dim', title: 'No devices' } });
  const { store, stream, source } = rig({ page, read: () => ({ device: dac(), strip: null }) });
  stream.open();
  source().send('fleet', { devices: [], hops: [] });
  await flush();
  assert.equal(store.shown(), null, 'an empty fleet leaves the card');
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }], hops: [] });
  await flush();
  assert.equal(store.shown(), 'Gungnir%202', 'the first device of the fleet is shown');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host');
});

await ok('a_device_the_page_holds_but_the_stream_does_not_follow_is_not_changed', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp() } });
  const { store, stream, source } = rig({ page });
  stream.open();
  const heard = [];
  for (const name of ['part', 'device', 'meters', 'volume']) store.on(name, (d) => heard.push(name));
  source().send('part', { device: 'Amp', name: 'meters', data: { live: false, meters: [1] } });
  source().send('device', { device: 'Amp', data: { ...amp(), meters: null } });
  source().send('meters', { device: 'Amp', live: false, meters: [1, 2] });
  assert.deepEqual(store.part('meters', 'Amp'), amp().meters);
  assert.deepEqual(heard, [], 'nobody was told');
});

await ok('a_fleet_that_no_longer_lists_a_followed_device_drops_it', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp() } });
  const { store, stream, source } = rig({ page });
  stream.follow(['Amp']);
  stream.open();
  const opened = FakeSource.all.length;
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }], hops: [] });
  assert.deepEqual(stream.followed(), ['Amp']);
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }], hops: [] });
  assert.deepEqual(stream.followed(), []);
  assert.equal(store.device('Amp'), null);
  assert.equal(FakeSource.all.length, opened + 1, 'the stream is opened again, once, without it');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host');
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }], hops: [] });
  assert.equal(FakeSource.all.length, opened + 1, 'a fleet that prunes nothing opens nothing');
  assert.equal(store.page().fleet.devices.length, 1);
});

await ok('a_fleet_that_prunes_two_followed_devices_reopens_the_stream_once', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp(), Other: amp() } });
  const { stream, source } = rig({ page });
  stream.follow(['Amp', 'Other']);
  stream.open();
  const opened = FakeSource.all.length;
  const first = source();
  first.send('fleet', { devices: [{ url: 'Gungnir%202' }], hops: [] });
  assert.deepEqual(stream.followed(), []);
  assert.equal(FakeSource.all.length, opened + 1, 'one reopen for both');
  assert.equal(first.closed, true);
});

await ok('a_fleet_that_prunes_a_followed_device_and_drops_the_shown_one_reopens_once', async () => {
  const fleet = { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }, { url: 'Other' }], hops: [] };
  const page = pageOf('Gungnir%202', dac(), { fleet, followed: { Other: amp() } });
  const { stream, source } = rig({ page, read: () => ({ device: amp(), strip: null }) });
  stream.follow(['Other']);
  stream.open();
  const before = FakeSource.all.length;
  source().send('fleet', { devices: [{ url: 'Amp' }], hops: [] });
  await flush();
  assert.deepEqual(stream.followed(), []);
  assert.equal(FakeSource.all.length, before + 1, 'one stream, on the device now shown');
  assert.equal(source().url, 'api/v1/events?device=Amp&needs=meters,host');
});

await ok('close_removes_its_listeners_and_nothing_reopens', async () => {
  const { store, stream, source, watching } = rig();
  stream.open();
  const live = source();
  live.send('open');
  stream.close();
  assert.equal(live.closed, true);
  assert.equal(watching.stops, 1, 'the visibility watch is stopped');
  const count = FakeSource.all.length;
  // A switch of device no longer opens a stream.
  store.replace(pageOf('Amp', amp()));
  assert.equal(FakeSource.all.length, count, 'the store\'s model is no longer listened to');
  // What the closed source still has queued reaches nothing.
  const heard = [];
  store.on('volume', (d) => heard.push(d));
  live.send('volume', { device: 'Amp', raw: 1 });
  live.send('error');
  await flush();
  assert.deepEqual(heard, []);
  assert.equal(store.state(), 'open', 'no lost link is made after the close');
  advance(REOPEN_MS * 3);
  assert.equal(FakeSource.all.length, count, 'no reopen timer is left');
  // A close during a lost link takes the pending reopen with it.
  const lostRig = rig();
  lostRig.stream.open();
  const dead = lostRig.source();
  dead.send('error');
  await flush();
  lostRig.stream.close();
  advance(REOPEN_MS * 2);
  assert.equal(FakeSource.all.length, 1, 'the reopen after an error does not run once closed');
});

await ok('a_woken_page_keeps_waiting_through_a_lost_link', async () => {
  const { store, stream, source, watcher, classes } = rig();
  stream.open();
  watcher().onHide();
  watcher().onShow();
  assert.equal(store.state(), 'waiting');
  source().send('error');
  await flush();
  assert.equal(store.state(), 'lost', 'lost shows over the wait');
  assert.equal(classes.has('lost'), true);
  assert.equal(classes.has('waking'), false, 'the waking notice gives way to the lost one');
  advance(REOPEN_MS - 1);
  assert.equal(store.state(), 'lost', 'still lost, the wait is not what shows');
  advance(1);
  assert.equal(FakeSource.all.length, 3, 'the stream opens again');
  source().send('open');
  assert.equal(store.state(), 'waiting', 'the first reading is still waited for');
  assert.equal(classes.has('waking'), true, 'dimmed as a waking page is');
  source().send('volume', { device: 'Gungnir%202', raw: 41 });
  assert.equal(store.state(), 'open');
  assert.equal(classes.has('lost') || classes.has('waking'), false);
  // a wait that had already ended is not revived by the reopen
  const done = rig();
  done.stream.open();
  done.watcher().onHide();
  done.watcher().onShow();
  advance(WAIT_MS);
  assert.equal(done.store.state(), 'open');
  done.source().send('error');
  await flush();
  advance(REOPEN_MS);
  done.source().send('open');
  assert.equal(done.store.state(), 'open');
});

await ok('a_fleet_that_no_longer_lists_the_shown_device_shows_the_first_it_lists_or_none', async () => {
  const fleet = { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }], hops: [] };
  const page = pageOf('Gungnir%202', dac(), { fleet });
  const { store, stream, source } = rig({ page, read: () => ({ device: amp(), strip: null }) });
  stream.open();
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }], hops: [] });
  assert.equal(store.shown(), 'Gungnir%202', 'a fleet that lists it leaves it shown');
  source().send('fleet', { devices: [{ url: 'Amp' }], hops: [] });
  await flush();
  assert.equal(store.shown(), 'Amp', 'the first listed is shown');
  assert.equal(store.device().name, 'Amp');
  source().send('fleet', { devices: [], hops: [] });
  assert.equal(store.shown(), null, 'none listed: the empty page');
  assert.equal(store.device(), null);
  assert.equal(store.page().fleet.devices.length, 0);
});

await ok('a_followed_device_sends_its_shape_and_readings_tagged', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp() } });
  const { store, stream, source } = rig({ page });
  stream.follow(['Amp']);
  stream.open();
  source().send('device', { device: 'Amp', data: { ...amp(), meters: null } });
  assert.equal(store.part('meters', 'Amp'), null);
  source().send('meters', { device: 'Amp', live: true, meters: [{ key: 'r', fraction: 0.5 }] });
  assert.equal(store.part('meters', 'Amp').meters[0].key, 'r');
  source().send('volume', { device: 'Gungnir%202', raw: 60 });
  assert.equal(store.part('volume').raw, 60);
  source().send('host', { track: { headline: 'x' } });
  assert.equal(store.page().host.track.headline, 'x');
  source().send('strip', { device: 'Gungnir%202', bars: [] });
});

await ok('closing_ends_the_stream_its_reopening_and_what_it_still_asked', async () => {
  const { stream, source } = rig();
  stream.open();
  source().send('error');
  await flush();
  stream.close();
  advance(REOPEN_MS * 2);
  assert.equal(FakeSource.all.filter((s) => !s.closed).length, 0);
  // A session answer that arrives after the close changes nothing, and neither does a switch.
  let answer;
  const late = rig({
    sessionFetch: () => new Promise((resolve) => { answer = resolve; }),
  });
  late.stream.open();
  late.source().send('error');
  late.stream.close();
  answer({ json: async () => ({ signed_in: false, guest: false }) });
  await flush();
  assert.deepEqual(late.exits, { out: 0, reload: 0 });
  late.store.replace(pageOf('Amp', amp()));
  assert.equal(FakeSource.all.length, 1, 'a closed stream does not follow a switch');
});

await ok('two_owners_ask_for_the_union_of_their_feeds_and_devices', () => {
  const { stream, source } = rig({ needs: [] });
  stream.open();
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202');
  stream.want('theme', { needs: ['meters'], follow: ['Amp'] });
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters&follow=Amp');
  stream.want('devices', { needs: ['meters', 'host'], follow: ['Amp', 'Other'] });
  assert.equal(source().url,
    'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp,Other', 'each word once');
  assert.deepEqual(stream.followed(), ['Amp', 'Other']);
  assert.equal(FakeSource.all.filter((s) => !s.closed).length, 1, 'one stream is open');
});

await ok('one_owner_releasing_leaves_the_other_owners_feeds', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp(), Other: amp() } });
  const { store, stream, source } = rig({ page, needs: [] });
  stream.open();
  stream.want('theme', { needs: ['meters'], follow: ['Amp'] });
  const release = stream.want('devices', { needs: ['host'], follow: ['Other'] });
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp,Other');
  const before = source();
  release();
  assert.notEqual(source(), before);
  assert.equal(before.closed, true);
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters&follow=Amp');
  assert.deepEqual(stream.followed(), ['Amp']);
  assert.equal(store.device('Other'), null, 'a device nobody follows any more is forgotten');
  assert.notEqual(store.device('Amp'), null, 'the one another owner follows is kept');
});

await ok('a_want_that_changes_nothing_reopens_nothing', () => {
  const { stream, source } = rig({ needs: [] });
  stream.open();
  stream.want('theme', { needs: ['meters'], follow: ['Amp'] });
  const count = FakeSource.all.length;
  stream.want('theme', { needs: ['meters'], follow: ['Amp'] });
  assert.equal(FakeSource.all.length, count, 'the same want again');
  stream.want('devices', { needs: ['meters'], follow: ['Amp'] });
  assert.equal(FakeSource.all.length, count, 'a second owner asking what the union holds');
  const release = stream.want('popup', { needs: [], follow: [] });
  release();
  assert.equal(FakeSource.all.length, count, 'an owner that asked for nothing');
  assert.equal(source().closed, false);
});

await ok('a_release_is_idempotent_and_never_drops_a_newer_want_of_the_owner', () => {
  const { stream, source } = rig({ needs: [] });
  stream.open();
  const first = stream.want('devices', { follow: ['Amp'] });
  const second = stream.want('devices', { follow: ['Other'] });
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&follow=Other', 'the newer replaces');
  first();
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&follow=Other', 'the old release is a no-op');
  second();
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202');
  const count = FakeSource.all.length;
  second();
  first();
  assert.equal(FakeSource.all.length, count, 'a release twice does nothing');
});

await ok('a_want_changed_while_waking_keeps_waiting_and_while_resting_or_lost_opens_nothing', async () => {
  const { store, stream, source, watcher } = rig({ needs: [] });
  stream.want('theme', { needs: ['meters'] });
  stream.open();
  watcher().onHide();
  const resting = FakeSource.all.length;
  stream.want('devices', { follow: ['Amp'] });
  assert.equal(FakeSource.all.length, resting, 'a resting page opens nothing');
  watcher().onShow();
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters&follow=Amp');
  assert.equal(store.state(), 'waiting');
  const woken = source();
  const release = stream.want('popup', { follow: ['Other'] });
  assert.notEqual(source(), woken, 'a changed union opens the stream again');
  assert.equal(store.state(), 'waiting', 'and the wait goes on');
  advance(WAIT_MS - 1);
  assert.equal(store.state(), 'waiting', 'for the new stream');
  advance(1);
  assert.equal(store.state(), 'open');
  // a lost link opens nothing until its reopen, on the union then
  source().send('error');
  await flush();
  const lost = FakeSource.all.length;
  release();
  assert.equal(FakeSource.all.length, lost, 'nothing opens while the link is lost');
  advance(REOPEN_MS);
  assert.equal(FakeSource.all.length, lost + 1);
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters&follow=Amp');
});

await ok('signals_follow_and_a_second_owners_follow_sit_side_by_side', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp(), Other: amp() } });
  const { store, stream, source } = rig({ page, needs: [] });
  stream.want('theme', { needs: ['meters', 'host'] });
  stream.open();
  stream.want('devices', { follow: ['Other'] });
  stream.follow(['Amp']);
  assert.equal(source().url,
    'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp,Other');
  stream.follow([]);
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Other',
    'the theme clearing its follow leaves the popup\'s device');
  assert.notEqual(store.device('Other'), null);
  stream.follow(['Amp']);
  stream.want('devices', { follow: [] });
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters,host&follow=Amp',
    'the popup leaving leaves the theme\'s line');
  stream.want('theme', { needs: ['meters'] });
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=meters',
    'a theme\'s own want replaces its follow too');
});

await ok('a_fleet_that_prunes_a_device_prunes_it_from_every_owner', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp(), Other: amp() } });
  const { stream, source } = rig({ page, needs: [] });
  stream.open();
  stream.follow(['Amp']);
  stream.want('devices', { follow: ['Amp', 'Other'] });
  const before = FakeSource.all.length;
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }, { url: 'Other' }], hops: [] });
  assert.deepEqual(stream.followed(), ['Other']);
  assert.equal(FakeSource.all.length, before + 1, 'one reopen');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&follow=Other');
});

await ok('the_strip_feed_is_a_need_and_nothing_wanting_it_does_not_receive_it', () => {
  const plain = rig({ needs: ['meters'] });
  plain.stream.open();
  const got = [];
  plain.store.on('strip', (d) => got.push(d));
  plain.source().send('strip', { device: 'Gungnir%202', bars: [] });
  assert.deepEqual(got, [], 'no owner asked for the strip');
  plain.stream.want('devices', { needs: ['strip'] });
  assert.equal(plain.source().url, 'api/v1/events?device=Gungnir%202&needs=meters,strip');
  plain.source().send('strip', { device: 'Gungnir%202', bars: [] });
  assert.equal(got.length, 1, 'an owner that asked for it receives it');
  assert.equal(streamUrl({ device: 'A', needs: ['strip'] }), 'api/v1/events?device=A&needs=strip');
});

await ok('the_same_feeds_in_another_order_or_repeated_reopen_nothing', () => {
  const { stream } = rig({ needs: [] });
  stream.open();
  stream.want('theme', { needs: ['host', 'meters'], follow: ['Amp', 'Other'] });
  const count = FakeSource.all.length;
  stream.want('theme', { needs: ['meters', 'host'], follow: ['Other', 'Amp'] });
  assert.equal(FakeSource.all.length, count, 'a reorder is no change');
  stream.want('devices', { needs: ['meters'], follow: ['Amp'] });
  const release = stream.want('devices', { needs: ['meters'], follow: ['Amp'] });
  release();
  stream.want('devices', { needs: ['meters'], follow: ['Amp'] });
  assert.equal(FakeSource.all.length, count, 'an owner released and added again with the same feeds');
});

await ok('a_device_that_leaves_the_fleet_for_an_event_is_followed_again_when_it_returns', () => {
  const page = pageOf('Gungnir%202', dac(), { followed: { Amp: amp(), Other: amp() } });
  const { stream, source } = rig({ page, needs: [] });
  stream.open();
  stream.follow(['Amp']);
  stream.want('devices', { follow: ['Amp', 'Other'] });
  const both = { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }, { url: 'Other' }], hops: [] };
  source().send('fleet', both);
  source().send('fleet', { devices: [{ url: 'Gungnir%202' }, { url: 'Amp' }], hops: [] });
  assert.deepEqual(stream.followed(), ['Amp']);
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&follow=Amp');
  const before = FakeSource.all.length;
  source().send('fleet', both);
  assert.deepEqual(stream.followed(), ['Amp', 'Other'], 'no new want was made');
  assert.equal(FakeSource.all.length, before + 1, 'one reopen');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&follow=Amp,Other');
});

await ok('a_hold_opens_the_union_once_when_it_ends', () => {
  const { stream, source } = rig({ needs: [] });
  stream.open();
  stream.want('theme', { needs: ['meters'], follow: ['Amp'] });
  const count = FakeSource.all.length;
  const end = stream.batch();
  stream.follow([]);
  stream.want('theme', { needs: ['host'] });
  stream.follow(['Other']);
  assert.equal(FakeSource.all.length, count, 'nothing opens while held');
  end();
  assert.equal(FakeSource.all.length, count + 1, 'one open for the whole change');
  assert.equal(source().url, 'api/v1/events?device=Gungnir%202&needs=host&follow=Other');
  end();
  const back = stream.batch();
  stream.want('theme', { needs: ['host'], follow: ['Other'] });
  back();
  assert.equal(FakeSource.all.length, count + 1, 'a batch that changed nothing opens nothing');
});

await ok('a_page_whose_device_was_renamed_while_its_stream_was_down_moves_to_a_listed_one', async () => {
  const fleet = { devices: [{ url: 'New', name: 'New' }], hops: [] };
  const r = rig({
    sessionFetch: async (path) => ({
      status: 200,
      json: async () => (path === 'api/v1/fleet' ? fleet : { signed_in: true, guest: false }),
    }),
    read: () => ({ device: dac({ name: 'New', url: 'New' }) }),
  });
  r.stream.open();
  // the daemon refuses the old name's address, so the stream errors every time
  FakeSource.all.at(-1).send('error');
  for (let i = 0; i < 4; i++) await flush();
  advance(REOPEN_MS);
  assert.equal(r.store.shown(), 'New');
  assert.match(FakeSource.all.at(-1).url, /device=New/);
});

console.log(`${n} core-stream checks passed`);
