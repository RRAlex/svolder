/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the page's start (core/boot.js): a sign-in link's code the page was opened with
// is spent on every browser, signed in already or not, so it does not stay usable.
// Run: node core-boot.mjs
import assert from 'node:assert/strict';
import { page } from './dom.mjs';

const CODE = 'abcdefghijklmnopqrstuv';
// the theme's mount has nothing to mount here; only the page's start is looked at
process.on('unhandledRejection', () => {});
console.warn = () => {};

let runs = 0;
/** Start boot.js on a page opened at `hash`, by a browser whose session is `signedIn`, drawn for a
 * guest when `guest`; returns the requests made and the reloads asked for. */
async function boot({ hash, signedIn, guest = false }) {
  const p = page(`<script type="application/json" id="svolder-page">${JSON.stringify({
    v: 1, viewer: { guest, writes: false }, fleet: { devices: [], hops: [] }, shown: null,
    device: null, followed: {}, card: null, host: null, strip: null,
  })}</script><div id="theme"></div>`);
  if (guest) p.document.body.classList.add('guest');
  p.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const asked = [];
  const reloads = [];
  const fetch = async (url, init = {}) => {
    asked.push({ url, body: init.body ?? null });
    return { ok: true, status: 200, json: async () => ({ signed_in: signedIn }) };
  };
  p.window.fetch = fetch;
  const listeners = [];
  p.window.addEventListener = (type, fn) => listeners.push({ type, fn });
  const location = { hash, pathname: '/', search: '', replace: (to) => reloads.push(to) };
  Object.assign(globalThis, {
    window: p.window,
    document: p.document,
    fetch,
    history: { replaceState: () => { location.hash = ''; } },
    location,
  });
  await import(`../../../bins/svolderd/web/core/boot.js?run=${++runs}`);
  await settle();
  const logins = asked.filter((a) => a.url === 'login').map((a) => JSON.parse(a.body));
  return { logins, reloads, ...changes(location, listeners) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Change the part after # of `location` as the address bar does: no reload of itself, one event.
 * `reloaded` collects the address each reload asked for would load. */
function changes(location, listeners) {
  const reloaded = [];
  location.reload = () => reloaded.push(location.hash);
  const go = (to) => {
    location.hash = to;
    for (const l of listeners) if (l.type === 'hashchange') l.fn({ type: 'hashchange' });
  };
  return { go, reloaded };
}

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

await ok('a_browser_not_signed_in_spends_the_link_and_reloads', async () => {
  const run = await boot({ hash: `#login=${CODE}`, signedIn: false });
  assert.deepEqual(run.logins, [{ link: CODE }]);
  assert.deepEqual(run.reloads, ['/']);
});

await ok('a_browser_signed_in_already_spends_the_link_and_stays', async () => {
  const run = await boot({ hash: `#login=${CODE}`, signedIn: true });
  assert.deepEqual(run.logins, [{ link: CODE }]);
  assert.deepEqual(run.reloads, []);
});

await ok('a_signed_in_browser_served_as_a_guest_spends_the_link_and_reloads', async () => {
  const run = await boot({ hash: `#login=${CODE}`, signedIn: true, guest: true });
  assert.deepEqual(run.logins, [{ link: CODE }]);
  assert.deepEqual(run.reloads, ['/']);
});

await ok('without_a_link_nothing_is_posted', async () => {
  const run = await boot({ hash: '', signedIn: true });
  assert.deepEqual(run.logins, []);
});

/** The sign-in page's start: login.js over its own forms. */
async function signIn(hash) {
  const p = page(`<form id="token-form"><input id="token"><button id="show">Show</button></form>
    <form id="pair-form"><input id="code"></form><p id="said"></p>`);
  const listeners = [];
  p.window.addEventListener = (type, fn) => listeners.push({ type, fn });
  const location = { hash, pathname: '/login', search: '', replace() {} };
  Object.assign(globalThis, {
    window: p.window,
    document: p.document,
    fetch: async () => ({ ok: false, status: 200, json: async () => ({ signed_in: false }) }),
    history: { replaceState: () => { location.hash = ''; } },
    location,
  });
  await import(`../../../bins/svolderd/web/core/login.js?run=${++runs}`);
  await settle();
  return changes(location, listeners);
}

// The page starts again with the link in its address, which the cases above spend.
await ok('a_link_that_arrives_in_a_tab_that_shows_the_page_starts_it_again', async () => {
  // one after the other: each start takes the globals over
  for (const start of [() => boot({ hash: '', signedIn: true }), () => signIn('')]) {
    const shown = await start();
    shown.go('#elsewhere');
    assert.deepEqual(shown.reloaded, [], 'another fragment is left alone');
    shown.go(`#login=${CODE}`);
    assert.deepEqual(shown.reloaded, [`#login=${CODE}`]);
  }
});

console.log(`core-boot: ${n} passed`);
process.exit(0);
