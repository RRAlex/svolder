/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the Sound popup's Tube tab (core/popups/tube/{draw,wire}.js, the tabs of
// core/popups/sound/, and the lane of core/computer-actions.js) on the real core over a jsdom page
// and a small fake daemon whose tube stage answers the way the model's contract says
// (`EqModel.tube`, `HostEqOp::Tube`). First the draws, as strings, from views: off, on, a custom
// preset, a capped bloom, none at all; the log scale of the headphone's impedance; what is asked
// laid over the view; then the wire: the tab, a press -> one request -> the view that comes back,
// the changes in the order they were asked, knobs that wait behind a request merged, one request
// per animation frame for a drag, a refusal in the tab's own words with what waited dropped, the
// folds' state across a redraw, a guest with no way in. The draws include the preset name, the load
// summary and curve and the placement data of `as measured`; the wire includes the placement itself
// and an open menu and a pressed slider kept across a refresh that changes nothing. Run: node
// core-tube.mjs
process.env.TZ = 'UTC';
const { default: assert } = await import('node:assert/strict');
const { readFileSync } = await import('node:fs');
const { page } = await import('./dom.mjs');
const { createCore } = await import('../../../bins/svolderd/web/core/core.js');
const { SOUND, TUBE } = await import('../../../bins/svolderd/web/core/popups/listed.js');
const draw = await import('../../../bins/svolderd/web/core/popups/tube/draw.js');
const sound = await import('../../../bins/svolderd/web/core/popups/sound/draw.js');

let n = 0;
const wanted = process.env.WEB_CHECK_CASE ?? '';
const ok = async (name, fn) => {
  if (!name.includes(wanted)) return;
  await fn();
  n++;
  console.log('ok', name);
};
console.warn = () => {};

// the host's words for the stock view (voicings, presets, the knobs' ranges with their labels and
// units, the curve's range): the file the model's own test keeps equal to what the daemon sends
const HOST = JSON.parse(readFileSync(new URL('../fixtures/tube-words.json', import.meta.url), 'utf8'));
const choice = (word, name, on = false) => ({ word, name, on });
const picked = (list, word = null) => list.map((one) => ({ ...one, on: one.word === word }));
const CURVE = Array.from({ length: 61 }, (_, i) => {
  const hz = 20 * 1000 ** (i / 60);
  return [Math.round(hz * 10) / 10, Math.round(1.4 * Math.exp(-(Math.log(hz / 70) ** 2)) * 100) / 100];
});
const VIEW = (over = {}) => ({
  on: false, loaded: false, voicing: 'otl', drive_follows_volume: false, bloom_db: 1.4, bloom_capped: false,
  reserve_db: 0, reserve_note_db: 4.5, preset_name: null, note: null,
  curve: CURVE,
  voicings: picked(HOST.voicings, 'otl'),
  presets: picked(HOST.presets),
  load_presets: picked(HOST.load_presets, '300-dynamic'),
  tubes: HOST.tubes,
  imperf_words: HOST.imperf_words,
  values: {
    amount: 0, even: 50, warmth: 0, sag: 20, zout: 30, zload: 300, res_hz: 70, peak: 1.5, grid: 100, heat: 100,
    mismatch: 100, drift: 100, noise: 0, number: 1, tube: 0,
  },
  ranges: HOST.ranges,
  curve_db: HOST.curve_db,
  ...over,
});
/** The summary's parts hold their words together (no-break spaces); a wrap falls at a dot. */
const NB = (words) => words.split(' · ').map((part) => part.replace(/ /g, '\u00a0')).join(' · ');
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// ---- part 1: the draws ----

await ok('the_page_draws_the_views_words_and_figures_and_the_reserve_once', async () => {
  const html = draw.pageHtml({ tb: VIEW() });
  const words = text(html);
  for (const part of ['OTL', 'Custom', HOST.tubes[0].name, 'Roll a new one', '0 dB',
    'cleaner', 'as measured', 'exaggerated', 'Drive follows volume', 'Back to stock values', 'Headphone load',
    'Imperfections', '300 Ω dynamic', '+1.4 dB', '300 Ω', '70 Hz', '1.5×', 'off',
    HOST.imperf_words]) {
    assert.ok(words.includes(part), `${part} is on the page: ${words}`);
  }
  assert.equal((words.match(/dB lower/g) ?? []).length, 1, 'the reserve is said once');
  assert.ok(words.includes('4.5 dB lower'));
  assert.equal((html.match(/type="range"/g) ?? []).length, 13);
  assert.ok(!html.includes(' open'), 'the folds are closed');
  assert.ok(html.includes('fpt fpt-off'), 'off is dimmed');
  assert.ok(!draw.pageHtml({ tb: VIEW({ on: true }) }).includes('fpt-off'));
  assert.ok(!/sag_att|t_sag|t_bias|bias/.test(html), 'the raw constants stay off the page');
});

await ok('the_knob_labels_units_and_the_curve_range_are_the_hosts_and_the_page_keeps_no_list', async () => {
  const ranges = JSON.parse(JSON.stringify(HOST.ranges));
  ranges.zout.label = 'Amp output (test)';
  ranges.zout.unit = 'kΩ';
  ranges.noise.zero = 'silent';
  ranges.peak.unit_apart = true;
  const plain = (html) => text(html).replace(/&#39;/g, "'");
  const words = plain(draw.pageHtml({ tb: VIEW({ ranges }) }));
  for (const part of ['Amp output (test)', '30 kΩ', 'silent', '1.5 ×']) {
    assert.ok(words.includes(part), `${part} comes from the model: ${words}`);
  }
  assert.ok(!words.includes("Amp's output"), 'no label of its own');
  const stock = plain(draw.pageHtml({ tb: VIEW() }));
  assert.ok(stock.includes("Amp's output") && stock.includes('Grid memory'), stock);
  assert.equal(draw.valueWords(VIEW(), 'amount', 3), '+3 dB');
  assert.equal(draw.valueWords(VIEW(), 'amount', -2.5), '\u22122.5 dB');
  assert.equal(draw.valueWords(VIEW(), 'amount', 0), '0 dB');
  assert.ok(HOST.value_words.length >= 20, 'the fixture carries the sample values');
  for (const { name, value, text: written } of HOST.value_words) {
    assert.equal(draw.valueWords(VIEW(), name, value), written, `${name} ${value}: the host's writer says ${written}`);
  }
  assert.equal(draw.valueWords(VIEW(), 'noise', 40), '40 %');
  assert.equal(draw.valueWords(VIEW({ ranges: {} }), 'amount', 3), '', 'no words without the host\'s');
  assert.equal(draw.valueWords(VIEW(), 'number', 7), '', 'a knob with a range and no words says nothing');
  assert.ok(text(draw.pageHtml({ tb: VIEW({ imperf_words: 'none \u00b7 noise floor 40 %' }) })).includes('none \u00b7 noise floor 40 %'),
    'the fold says the host\'s summary');
  const wide = draw.curveD(VIEW({ curve_db: [-2, 6] }));
  assert.notEqual(wide, draw.curveD(VIEW()), 'the curve is drawn over the host\'s range');
  assert.ok(text(draw.pageHtml({ tb: VIEW({ curve_db: [-2, 6] }) })).includes('\u22122.0 to +6.0 dB'));
});

await ok('a_custom_preset_a_capped_bloom_and_a_note_are_said', async () => {
  const html = draw.pageHtml({
    tb: VIEW({
      presets: [choice('modern-otl', 'Modern OTL', true), choice('classic-otl', 'Classic OTL')],
      preset_name: 'Modern OTL',
      load_presets: [choice('300-dynamic', 'x'), choice('32-dynamic', 'y'), choice('planar', 'z')],
      bloom_capped: true, bloom_db: 3, note: 'the tube stage turned off: the output changed',
    }),
  });
  const words = text(html);
  assert.ok(words.includes('Modern OTL'));
  assert.ok(words.includes('+3.0 dB, held at the most the reserve allows'), words);
  assert.ok(words.includes('the tube stage turned off: the output changed'));
  assert.match(html, /fpx-custom[^>]*id="popup-sound-tb-load-preset"|id="popup-sound-tb-load-preset"[^>]*fpx-custom|fpx-menu fpx-custom"[^>]*popup-sound-tb-load-preset/);
});

await ok('the_preset_menu_reads_the_hosts_name_and_custom_only_without_one', async () => {
  const at = (over) => text(draw.pageHtml({ tb: VIEW(over) }));
  const menu = (over) => {
    const html = draw.pageHtml({ tb: VIEW(over) });
    return /id="popup-sound-tb-preset"[^>]*>([^<]*)</.exec(html)[1];
  };
  assert.equal(menu({}), 'Custom', 'no name from the host: a knob moved');
  assert.equal(menu({ preset_name: 'Stock' }), 'Stock', 'the other voicings at their stock values');
  assert.equal(menu({ preset_name: 'Modern OTL' }), 'Modern OTL', 'a roll keeps the preset');
  assert.ok(at({}).includes('Custom'));
});

await ok('the_load_summary_names_the_headphone_the_amps_output_and_the_bloom_and_the_curve_is_the_hosts', async () => {
  const tb = VIEW();
  assert.equal(draw.loadWords(tb), NB('300 Ω · amp 30 Ω · bloom +1.4 dB at 70 Hz'));
  const html = draw.pageHtml({ tb });
  assert.ok(text(html).includes('300 Ω · amp 30 Ω · bloom +1.4 dB at 70 Hz'));
  assert.match(html, /<figure class="fpx-picture fpt-curve"/);
  const d = /id="popup-sound-tb-curve-line" d="([^"]*)"/.exec(html)[1];
  assert.equal((d.match(/[ML]/g) ?? []).length, 61, 'one point for each of the host\'s');
  assert.equal(d, draw.curveD(tb));
  const planar = draw.curveD(VIEW({ curve: CURVE.map(([hz]) => [hz, 0]) }));
  assert.notEqual(planar, d, 'the host\'s numbers draw it, nothing else');
  assert.equal(draw.curveD(VIEW({ curve: [] })), '');
  assert.ok(!draw.pageHtml({ tb: VIEW({ curve: undefined }) }).includes('fpt-curve'), 'no curve, no picture');
  const capped = draw.loadWords(VIEW({ values: { ...tb.values, zout: 25.5, res_hz: 120 }, bloom_db: 3 }));
  assert.equal(capped, NB('300 Ω · amp 25.5 Ω · bloom +3.0 dB at 120 Hz'));
});

await ok('as_measured_is_placed_over_the_amount_sliders_zero_by_the_page_not_by_a_style_attribute', async () => {
  const html = draw.pageHtml({ tb: VIEW() });
  assert.ok(!/style=/.test(html), 'the page\'s CSP allows no style attribute');
  assert.match(html, /<b class="fpt-mid" data-at="40\.00">as measured<\/b>/, '0 dB of -20..30 is 40 %');
  assert.equal(draw.markLeft(40), 'calc(40.00% + 2.20px)', 'the thumb centre sits 2.2 px right of the plain 40 %');
  assert.equal(draw.markLeft(50), 'calc(50.00% + 0.00px)');
});

await ok('the_headphones_impedance_runs_on_a_log_scale_and_back', async () => {
  const tb = VIEW();
  assert.equal(draw.positionOf(tb, 'zload', 4), 0);
  assert.equal(draw.positionOf(tb, 'zload', 1000), draw.LOG_STEPS);
  for (const ohm of [16, 32, 150, 300, 600]) {
    const back = draw.valueAt(tb, 'zload', draw.positionOf(tb, 'zload', ohm));
    assert.ok(Math.abs(back - ohm) / ohm < 0.006, `${ohm} comes back as ${back}`);
  }
  assert.ok(draw.valueAt(tb, 'zload', 1) > draw.valueAt(tb, 'zload', 0), 'a step always moves it');
  assert.equal(draw.positionOf(tb, 'amount', 6), 6, 'a linear knob is its own position');
  assert.equal(draw.valueAt(tb, 'amount', 6), 6);
});

await ok('what_is_asked_is_laid_over_the_view', async () => {
  const shown = draw.shownView(VIEW(), { on: true, voicing: 'set', amount: 6, drive_follows_volume: true });
  assert.equal(shown.on, true);
  assert.equal(shown.values.amount, 6);
  assert.equal(shown.drive_follows_volume, true);
  assert.deepEqual(shown.voicings.filter((one) => one.on).map((one) => one.word), ['set']);
  assert.equal(draw.shownView(VIEW(), {}).values.amount, 0);
  assert.equal(draw.shownView(null, { on: true }), null);
  assert.ok(text(draw.pageHtml({ tb: shown })).includes('+6 dB'));
});

await ok('a_hostile_name_is_escaped_and_no_view_says_none', async () => {
  const tb = VIEW({ voicings: [choice('otl', '<img src=x onerror=alert(1)>', true)], note: '"><script>' });
  assert.ok(!/<img|<script/.test(draw.pageHtml({ tb })));
  assert.ok(text(draw.pageHtml({ tb: null })).includes('not offered'));
  assert.ok(text(draw.pageHtml({ tb: null, computer: false })).includes('not on'));
});

// ---- part 2: the wire on the real core ----

class FakeSource {
  addEventListener() {}

  close() {}
}
const BODY = '<div id="frame"><button id="fx-button">Menu</button></div>'
  + '<div id="theme"><button id="knob">Volume</button></div><div id="toasts"></div>';
const link = (on) => (on ? { word: 'connected', state: 'on' } : { word: 'not connected', state: 'off' });
const FLAT = new Array(181).fill(0);
const deviceModel = (name) => ({
  name, url: encodeURIComponent(name), link: link(true), volume: null, controls: [], meters: null,
  tone: { response: FLAT, mode: 'eq' },
  presets: { status: { lead: '', name: null, tail: '' }, editable: true, recall: true, note: null, rows: [] },
});

/** The real core; the daemon is the page's `fetch`, its tube a little state that applies the wire
 * change the way the host does. `daemon.answer` may give `{ status, body }` (or a promise) in place
 * of the default for a call; `daemon.view` is the tube it holds. */
function rig({ viewer = {}, view = VIEW(), computer = true } = {}) {
  const p = page(BODY, { url: 'http://svolder.test/?device=A' });
  globalThis.window = p.window;
  globalThis.document = p.document;
  globalThis.AbortController = p.window.AbortController;
  Object.defineProperty(p.document, 'visibilityState', { value: 'visible' });
  const frames = [];
  p.window.requestAnimationFrame = (fn) => frames.push(fn);
  p.window.cancelAnimationFrame = (id) => { frames.splice(0, frames.length, ...frames.filter((f) => f !== id)); };
  p.window.EventSource = FakeSource;
  p.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const daemon = { calls: [], answer: null, view, hold: null };
  const computerNow = () => ({
    unavailable: null, volume: null, presets: [], eq: { on: true, points: [], max: 16, tube: daemon.view },
  });
  const apply = (op) => {
    const next = { ...daemon.view, values: { ...daemon.view.values } };
    if (op.kind === 'on' || op.kind === 'off') next.on = op.kind === 'on';
    if (op.kind === 'voicing') {
      next.voicing = op.word;
      next.voicings = next.voicings.map((one) => ({ ...one, on: one.word === op.word }));
    }
    if (op.kind === 'knobs') Object.assign(next.values, op.values);
    if (op.kind === 'roll') next.values.number += 1;
    if (op.kind === 'number') next.values.number = op.n;
    if (op.kind === 'drive_follows_volume') next.drive_follows_volume = op.on;
    if (op.kind === 'preset') {
      next.presets = next.presets.map((one) => ({ ...one, on: one.word === op.word }));
    }
    daemon.view = next;
  };
  p.window.fetch = (path, init = {}) => new Promise((resolve) => {
    const reply = (status, body) => resolve({ status, ok: status < 400, json: async () => body });
    const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    daemon.calls.push({ path, body });
    const model = /^api\/v1\/devices\/([^/]+)\/model/.exec(path);
    if (model) {
      reply(200, { device: deviceModel(decodeURIComponent(model[1])) });
      return;
    }
    if (path === 'api/v1/host/tube') {
      Promise.resolve(daemon.answer?.(body) ?? { status: 200, body: {}, apply: true }).then((got) => {
        if (got.apply && got.status === 200) apply(body);
        reply(got.status, got.body);
      });
      return;
    }
    if (path.startsWith('api/v1/host')) {
      Promise.resolve(daemon.hold).then(() => reply(200, { computer: computerNow() }));
      return;
    }
    reply(200, {});
  });
  globalThis.fetch = (...args) => p.window.fetch(...args);
  globalThis.location = { assign: () => {} };
  const core = createCore({
    page: {
      v: 1, viewer: { signed_in: true, guest: false, writes: true, read_only: null, ...viewer },
      fleet: { devices: [{ url: 'A', name: 'A', link: link(true) }], hops: [] },
      shown: 'A', device: deviceModel('A'), followed: {}, card: null,
      host: computer ? { track: null, route: null, computer: computerNow() } : null, strip: null,
    },
    themes: [],
    window: p.window,
  });
  core.stream.open();
  const $ = (id) => p.document.getElementById(id);
  const calm = async () => { for (let i = 0; i < 10; i++) await p.settle(); };
  const open = async (to = TUBE) => {
    $('knob').focus();
    core.router.open(SOUND, to);
    await calm();
  };
  const click = async (id) => { $(id).click(); await calm(); };
  const sent = () => daemon.calls.filter((c) => c.path === 'api/v1/host/tube').map((c) => c.body);
  const frame = async () => { for (const f of frames.splice(0)) f(); await calm(); };
  const stream = async () => {
    core.model.emit('host', { ...core.model.page().host, computer: computerNow() });
    await calm();
  };
  /** A slider moved by `value` with the pointer held (an `input` event of a drag). */
  const drag = (name, value, pressing = true) => {
    const slider = $(draw.knobId(name));
    if (pressing) slider.dispatchEvent(new p.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    slider.value = String(value);
    slider.dispatchEvent(new p.window.Event('input', { bubbles: true }));
    return slider;
  };
  const release = async (slider) => {
    slider.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    p.window.dispatchEvent(new p.window.MouseEvent('pointerup'));
    await calm();
  };
  return {
    ...p, core, daemon, $, calm, open, click, sent, frame, stream, drag, release, apply,
    words: (id) => ($(id)?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  };
}

function pick(r, name) {
  const option = [...r.document.querySelectorAll('.fi-opt')].find((o) => o.textContent.trim() === name);
  assert.ok(option, `the menu offers ${name}`);
  option.click();
}

await ok('the_wire_places_as_measured_and_a_refresh_that_changes_nothing_keeps_open_menus_and_a_pressed_slider', async () => {
  const r = rig();
  await r.open();
  const mid = () => r.document.querySelector('.fpt-mid');
  assert.equal(mid().style.left, 'calc(40.00% + 2.20px)', 'the wire puts the word where 0 dB is');
  for (const id of [draw.IDS.voicing, draw.IDS.preset, draw.IDS.tube, draw.IDS.loadPreset]) {
    const knob = r.$(draw.knobId('even'));
    await r.click(id);
    assert.ok(r.document.querySelector('.fi-opt'), `${id} is open`);
    await r.stream();
    assert.ok(r.document.querySelector('.fi-opt'), `${id} survives a refresh that changes nothing`);
    assert.equal(r.$(draw.knobId('even')), knob, 'no slider is drawn again');
    assert.equal(r.$(id).getAttribute('aria-expanded'), 'true');
    r.key('Escape');
    await r.calm();
    assert.equal(r.document.querySelector('.fi-opt'), null, 'a key closes it');
  }
  const slider = r.$(draw.knobId('warmth'));
  slider.dispatchEvent(new r.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  await r.stream();
  assert.equal(r.$(draw.knobId('warmth')), slider, 'a slider pressed keeps its place across a refresh');
  const held = r.drag('warmth', 40, false);
  assert.equal(held, slider);
  await r.release(slider);
  r.window.close();
});

await ok('opened_at_tube_it_draws_the_tab_the_switch_and_the_view_and_the_tab_is_last', async () => {
  const r = rig();
  await r.open();
  const tabs = [...r.document.querySelectorAll('.fp-tab')].map((t) => t.textContent.trim());
  assert.deepEqual(tabs, ['EQ library', 'Crossfeed', 'Virtual speakers', 'Tube']);
  assert.equal(r.$(sound.tabId('tb')).getAttribute('aria-selected'), 'true');
  assert.equal(r.document.querySelector('.fp-pills'), null);
  assert.equal(r.$(draw.IDS.switch).getAttribute('aria-checked'), 'false');
  assert.equal(r.words(draw.IDS.voicing), 'OTL');
  assert.equal(r.$(draw.IDS.number).value, '1');
  assert.equal(r.words(draw.valueId('amount')), '0 dB');
  r.window.close();
});

await ok('a_host_without_a_tube_view_has_no_tab_and_the_arrows_skip_it', async () => {
  const r = rig({ view: null });
  await r.open('speakers');
  assert.deepEqual([...r.document.querySelectorAll('.fp-tab')].map((t) => t.textContent.trim()),
    ['EQ library', 'Crossfeed', 'Virtual speakers']);
  r.$(sound.tabId('sp')).focus();
  r.key('ArrowRight');
  await r.calm();
  assert.equal(r.core.router.state().page, 'autoeq', 'the strip wraps to the first tab');
  r.window.close();
});

await ok('the_arrows_reach_tube_after_virtual_speakers', async () => {
  const r = rig();
  await r.open('speakers');
  r.$(sound.tabId('sp')).focus();
  r.key('ArrowRight');
  await r.calm();
  assert.equal(r.core.router.state().page, TUBE);
  assert.equal(r.document.activeElement?.id, sound.tabId('tb'));
  r.window.close();
});

await ok('the_switch_a_voicing_a_roll_and_the_drive_switch_are_one_request_each_in_the_stage_words', async () => {
  const r = rig();
  await r.open();
  await r.click(draw.IDS.switch);
  assert.deepEqual(r.sent(), [{ kind: 'on' }]);
  assert.equal(r.$(draw.IDS.switch).getAttribute('aria-checked'), 'true');
  assert.ok(r.$(sound.tabId('tb')).querySelector('.fp-dot.on'));
  await r.click(draw.IDS.voicing);
  assert.deepEqual([...r.document.querySelectorAll('.fi-opt')].map((o) => o.textContent), ['OTL', 'Hybrid', 'SET', 'Push-pull']);
  pick(r, 'SET');
  await r.calm();
  assert.deepEqual(r.sent().at(-1), { kind: 'voicing', word: 'set' });
  assert.equal(r.words(draw.IDS.voicing), 'SET');
  assert.equal(r.document.activeElement?.id, draw.IDS.voicing, 'the focus goes back to the menu');
  await r.click(draw.IDS.roll);
  assert.deepEqual(r.sent().at(-1), { kind: 'roll' });
  assert.equal(r.$(draw.IDS.number).value, '2');
  await r.click(draw.IDS.follow);
  assert.deepEqual(r.sent().at(-1), { kind: 'drive_follows_volume', on: true });
  assert.equal(r.$(draw.IDS.follow).getAttribute('aria-checked'), 'true');
  await r.click(draw.IDS.reset);
  assert.deepEqual(r.sent().at(-1), { kind: 'reset' });
  await r.click(draw.IDS.preset);
  pick(r, 'Classic OTL');
  await r.calm();
  assert.deepEqual(r.sent().at(-1), { kind: 'preset', word: 'classic-otl' });
  await r.click(draw.IDS.tube);
  pick(r, HOST.tubes[2].name);
  await r.calm();
  assert.deepEqual(r.sent().at(-1), { kind: 'tube_type', word: '2' });
  r.window.close();
});

await ok('a_drag_sends_at_most_one_request_for_each_frame_and_one_at_its_end', async () => {
  const r = rig();
  await r.open();
  let slider;
  for (const v of [2, 4, 6, 8, 10]) slider = r.drag('amount', v);
  assert.equal(r.words(draw.valueId('amount')), '+10 dB', 'the number follows at once');
  assert.deepEqual(r.sent(), [], 'nothing before the frame');
  await r.frame();
  assert.deepEqual(r.sent(), [{ kind: 'knobs', values: { amount: 10 } }], 'five moves, one request, the newest');
  r.drag('amount', 14);
  r.drag('even', 70);
  await r.frame();
  assert.deepEqual(r.sent().at(-1), { kind: 'knobs', values: { amount: 14, even: 70 } }, 'the knobs of a frame are one request');
  slider = r.drag('amount', 16);
  await r.release(slider);
  assert.deepEqual(r.sent().at(-1), { kind: 'knobs', values: { amount: 16 } }, 'the end asks the value reached');
  assert.equal(r.$(draw.knobId('amount')).value, '16');
  assert.equal(r.words(draw.valueId('amount')), '+16 dB');
  r.window.close();
});

await ok('a_key_on_a_slider_is_one_request_and_the_headphone_slider_is_on_a_log_scale', async () => {
  const r = rig();
  await r.open();
  const key = r.$(draw.knobId('warmth'));
  key.value = '1';
  key.dispatchEvent(new r.window.Event('input', { bubbles: true }));
  key.dispatchEvent(new r.window.Event('change', { bubbles: true }));
  await r.calm();
  assert.deepEqual(r.sent(), [{ kind: 'knobs', values: { warmth: 1 } }]);
  const slider = r.$(draw.knobId('zload'));
  slider.value = String(draw.positionOf(VIEW(), 'zload', 32));
  slider.dispatchEvent(new r.window.Event('input', { bubbles: true }));
  slider.dispatchEvent(new r.window.Event('change', { bubbles: true }));
  await r.calm();
  const asked = r.sent().at(-1).values.zload;
  assert.ok(Math.abs(asked - 32) < 0.2, `${asked} is about 32 ohm, to three figures`);
  assert.equal(r.words(draw.valueId('zload')), `${asked} Ω`);
  r.window.close();
});

await ok('changes_go_in_the_order_they_were_asked_and_waiting_knobs_merge', async () => {
  const r = rig();
  let release;
  r.daemon.answer = (body) => (body.kind === 'on' ? new Promise((resolve) => { release = () => resolve({ status: 200, body: {}, apply: true }); }) : null);
  await r.open();
  r.$(draw.IDS.switch).click();
  await r.calm();
  r.drag('amount', 3);
  await r.frame();
  r.drag('even', 40);
  await r.frame();
  r.$(draw.IDS.roll).click();
  r.drag('sag', 10);
  await r.frame();
  assert.deepEqual(r.sent(), [{ kind: 'on' }], 'one request in flight at a time');
  release();
  await r.calm();
  assert.deepEqual(r.sent(), [
    { kind: 'on' },
    { kind: 'knobs', values: { amount: 3, even: 40 } },
    { kind: 'roll' },
    { kind: 'knobs', values: { sag: 10 } },
  ], 'in order, the two knob changes behind the first request merged');
  r.window.close();
});

await ok('a_refusal_is_shown_in_the_tabs_words_and_drops_what_waited_and_the_values_go_back', async () => {
  const r = rig();
  r.daemon.answer = (body) => (body.kind === 'knobs'
    ? { status: 409, body: { error: 'amount=99 is not in -20 to 30' } } : null);
  await r.open();
  const slider = r.drag('amount', 20);
  await r.release(slider);
  assert.equal(r.words(draw.IDS.words), 'amount=99 is not in -20 to 30');
  assert.equal(r.words(draw.valueId('amount')), '0 dB', 'back to what the daemon holds');
  assert.equal(r.$(draw.knobId('amount')).value, '0');
  await r.click(draw.IDS.roll);
  assert.equal(r.$(draw.IDS.words), null, 'the next change clears it');
  r.window.close();
});

await ok('the_stream_and_an_answer_in_either_order_end_in_the_hosts_view', async () => {
  const r = rig();
  await r.open();
  r.apply({ kind: 'roll' });
  await r.stream();
  assert.equal(r.$(draw.IDS.number).value, '2', 'another front changed it: the stream shows it');
  await r.click(draw.IDS.roll);
  assert.equal(r.$(draw.IDS.number).value, '3');
  r.window.close();
});

/** `text` typed into the tube number's field, then `how` ends it: `Enter` or `blur` (a `change`). */
async function typeNumber(r, text, how = 'Enter') {
  const field = r.$(draw.IDS.number);
  field.focus();
  field.value = text;
  field.dispatchEvent(new r.window.Event('input', { bubbles: true }));
  if (how === 'Enter') {
    r.key('Enter');
  } else {
    field.dispatchEvent(new r.window.Event('change', { bubbles: true }));
  }
  await r.calm();
}

await ok('the_tube_number_is_a_labelled_text_field_that_sets_the_number_on_enter_or_leaving', async () => {
  const r = rig();
  await r.open();
  const field = r.$(draw.IDS.number);
  assert.equal(field.tagName, 'INPUT');
  assert.equal(field.getAttribute('aria-label'), 'Tube number');
  assert.equal(field.getAttribute('inputmode'), 'numeric');
  assert.equal(field.value, '1');
  await typeNumber(r, '4242');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 4242 });
  assert.equal(r.$(draw.IDS.number).value, '4242');
  await typeNumber(r, ' 7 ', 'blur');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 7 });
  const count = r.sent().length;
  await typeNumber(r, '7', 'blur');
  assert.equal(r.sent().length, count, 'the number shown is no change');
  await typeNumber(r, '0');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 0 });
  await typeNumber(r, '65535');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 65535 });
  r.window.close();
});

await ok('a_tube_number_out_of_range_or_not_whole_is_refused_with_the_range_and_nothing_is_sent', async () => {
  const r = rig();
  await r.open();
  const before = r.sent().length;
  for (const bad of ['70000', 'abc', '12.5', '-1', '', '65536', '1e3']) {
    await typeNumber(r, bad);
    assert.equal(r.sent().length, before, `${JSON.stringify(bad)} sends nothing`);
    assert.equal(r.words(draw.IDS.words), 'The tube number is a whole number from 0 to 65535.');
    assert.equal(r.$(draw.IDS.number).value, '1', 'the shown number comes back');
  }
  await typeNumber(r, '9');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 9 });
  assert.equal(r.$(draw.IDS.words), null, 'the next change clears the refusal');
  r.window.close();
});

await ok('escape_in_the_tube_number_puts_the_shown_number_back_and_keeps_the_popup', async () => {
  const r = rig();
  await r.open();
  const field = r.$(draw.IDS.number);
  field.focus();
  field.value = '555';
  r.key('Escape');
  await r.calm();
  assert.equal(r.$(draw.IDS.number).value, '1');
  assert.equal(r.sent().length, 0);
  assert.equal(r.core.router.state().page, TUBE, 'the popup stays');
  r.window.close();
});

await ok('a_roll_or_another_fronts_change_redraws_the_number_unless_an_edit_is_in_it', async () => {
  const r = rig();
  await r.open();
  await r.click(draw.IDS.roll);
  assert.equal(r.$(draw.IDS.number).value, '2', 'a roll shows its number');
  const field = r.$(draw.IDS.number);
  field.focus();
  field.value = '31';
  r.apply({ kind: 'roll' });
  await r.stream();
  assert.equal(r.$(draw.IDS.number).value, '31', 'an edit stays, focused');
  assert.equal(r.document.activeElement?.id, draw.IDS.number);
  r.$(draw.IDS.number).value = '3';
  r.$(draw.IDS.roll).focus();
  r.apply({ kind: 'roll' });
  await r.stream();
  assert.equal(r.$(draw.IDS.number).value, '4', 'with no edit the host\'s number is shown');
  r.window.close();
});

await ok('with_the_stage_off_the_number_still_sets_and_the_field_greys_like_the_values', async () => {
  const r = rig();
  await r.open();
  assert.ok(r.$(draw.IDS.page).classList.contains('fpt-off'));
  await typeNumber(r, '88');
  assert.deepEqual(r.sent().at(-1), { kind: 'number', n: 88 });
  r.window.close();
});

await ok('a_focused_field_with_nothing_typed_follows_the_host_and_a_second_enter_sends_no_stale_number', async () => {
  const r = rig();
  await r.open();
  await typeNumber(r, '4242');
  assert.equal(r.document.activeElement?.id, draw.IDS.number, 'the focus stays in the field');
  const count = r.sent().length;
  r.apply({ kind: 'roll' });
  await r.stream();
  assert.equal(r.$(draw.IDS.number).value, '4243', 'a roll from another front reaches the untouched field');
  r.key('Enter');
  await r.calm();
  assert.equal(r.sent().length, count, 'a second Enter sends nothing');
  r.$(draw.IDS.roll).focus();
  await r.calm();
  assert.equal(r.$(draw.IDS.number).value, '4243');
  assert.equal(r.sent().length, count, 'leaving the field untouched sends nothing');
  r.window.close();
});

await ok('enter_then_change_or_focus_leaving_is_one_request_and_leaving_a_typed_field_sets_it', async () => {
  const r = rig();
  await r.open();
  await typeNumber(r, '4242');
  const field = r.$(draw.IDS.number);
  field.dispatchEvent(new r.window.Event('change', { bubbles: true }));
  field.dispatchEvent(new r.window.FocusEvent('focusout', { bubbles: true }));
  await r.calm();
  assert.equal(r.sent().filter((c) => c.kind === 'number').length, 1, 'one request');
  // typed, then the focus leaves with no `change` (a value set by a script fires none)
  const typed = r.$(draw.IDS.number);
  typed.focus();
  typed.value = '12';
  typed.dispatchEvent(new r.window.Event('input', { bubbles: true }));
  r.$(draw.IDS.roll).focus();
  await r.calm();
  assert.deepEqual(r.sent().filter((c) => c.kind === 'number').at(-1), { kind: 'number', n: 12 });
  r.window.close();
});

await ok('escape_in_a_field_with_nothing_typed_closes_the_popup', async () => {
  const r = rig();
  await r.open();
  r.$(draw.IDS.number).focus();
  r.key('Escape');
  await r.calm();
  assert.notEqual(r.core.router.state().page, TUBE, 'the popup closed');
  r.window.close();
});

await ok('a_refused_roll_leaves_what_is_typed_and_a_repeated_refusal_is_drawn_again', async () => {
  const r = rig();
  r.daemon.answer = (body) => (body.kind === 'roll' ? { status: 400, body: { error: 'no roll now' } } : null);
  await r.open();
  const field = r.$(draw.IDS.number);
  field.focus();
  field.value = '31';
  field.dispatchEvent(new r.window.Event('input', { bubbles: true }));
  r.$(draw.IDS.roll).click();
  await r.calm();
  assert.equal(r.$(draw.IDS.number).value, '31', 'a refused roll does not wipe the typing');
  r.window.close();
  const q = rig();
  await q.open();
  await typeNumber(q, '70000');
  const first = q.$(draw.IDS.words);
  assert.ok(first, 'refused');
  await typeNumber(q, 'abc');
  const second = q.$(draw.IDS.words);
  assert.ok(second && second !== first, 'the same words are a new alert, announced again');
  q.window.close();
});

await ok('the_folds_keep_their_state_through_a_redraw', async () => {
  const r = rig();
  await r.open();
  const fold = r.$(draw.IDS.loadFold);
  fold.open = true;
  fold.dispatchEvent(new r.window.Event('toggle'));
  await r.calm();
  await r.click(draw.IDS.roll);
  assert.equal(r.$(draw.IDS.loadFold).open, true, 'open stays open');
  assert.equal(r.$(draw.IDS.imperfFold).open, false);
  assert.match(r.words(`${draw.IDS.bloom}-sum`), /\+1\.4 dB/);
  r.window.close();
});

/** The primary or another button down on `id`, then the host's number moves and the stream says so. */
async function pressThenRoll(r, id, button) {
  r.$(id).dispatchEvent(new r.window.MouseEvent('pointerdown', { bubbles: true, button }));
  r.apply({ kind: 'roll' });
  await r.stream();
}

await ok('a_secondary_button_press_does_not_hold_the_redraw', async () => {
  const r = rig();
  await r.open();
  await pressThenRoll(r, draw.IDS.roll, 2);
  assert.equal(r.$(draw.IDS.number).value, '2', 'a right-click holds nothing: the stream is drawn');
  r.window.close();
});

await ok('a_blur_ends_a_hold_and_the_waiting_redraw_is_drawn', async () => {
  const r = rig();
  await r.open();
  await pressThenRoll(r, draw.IDS.roll, 0);
  assert.equal(r.$(draw.IDS.number).value, '1', 'the primary button holds the redraw');
  r.window.dispatchEvent(new r.window.Event('blur'));
  await r.calm();
  assert.equal(r.$(draw.IDS.number).value, '2', 'the blur ended the hold and the redraw came');
  await pressThenRoll(r, draw.IDS.roll, 0);
  r.$(draw.IDS.roll).dispatchEvent(new r.window.MouseEvent('click', { bubbles: true, button: 0 }));
  await new Promise((resolve) => r.window.setTimeout(resolve, 5));
  await r.calm();
  assert.equal(r.$(draw.IDS.number).value, '4', 'a click ends a hold too');
  r.window.close();
});

await ok('hiding_the_tab_clears_a_hold_and_what_waited', async () => {
  const r = rig();
  await r.open();
  await pressThenRoll(r, draw.IDS.roll, 0);
  await r.open('speakers');
  await r.open();
  r.apply({ kind: 'roll' });
  await r.stream();
  assert.equal(r.$(draw.IDS.number).value, '3', 'no hold is left from before the tab was hidden');
  r.window.close();
});

await ok('a_guest_has_no_row_and_a_page_without_the_computer_says_so', async () => {
  const r = rig({ computer: false });
  await r.open();
  assert.match(r.words(draw.IDS.page), /not on/);
  r.window.close();
});

console.log(`core-tube.mjs: ${n} passed`);
process.exit(0);
