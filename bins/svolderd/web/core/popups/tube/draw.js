/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The Tube tab of the Sound popup as strings (model in, markup out; no DOM, no state). Every
// word, range, step, menu and figure is the host's (`EqModel.tube`, which the daemon builds from
// the stage's own view and the plugin's port table): this file lays them out and works out
// nothing of the sound. What the viewer has asked and the model has not yet answered is laid over
// the view by `shownView`.
//
// The page, in order: what the stage says (a note), the reserve said once, Voicing and Preset as
// two menus on one row, the tube in use (its number is a field that takes a typed number) and
// "Roll a new one", then the essentials as sliders (Amount with its three words and a small
// "Drive follows volume" switch under it; Even/odd, Warmth, Sag), a button that puts the voicing's
// knobs back, and two folds: Headphone load (its summary names the headphone, the amp's output and
// the bloom; inside, the load's curve as the host worked it out) and Imperfections. The on/off
// switch is the popup's header (`switchHtml`). Off is dimmed and still editable. Classes are
// frame.css's `fpx-*`, `fpl-*`, `fpe-*` and `fpt-*`, which read the `--frame-*` tokens alone.

import { attr, esc } from '../../html.js';
import { dbText, fixedEven } from '../../words.js';

/** The id of `part` of the Tube tab. */
export const xid = (part) => `popup-sound-tb-${part}`;

/** The places and controls a wire reaches by id. */
export const IDS = Object.freeze({
  switch: xid('switch'),
  page: xid('page'),
  words: xid('words'),
  voicing: xid('voicing'),
  preset: xid('preset'),
  tube: xid('tube'),
  number: xid('number'),
  roll: xid('roll'),
  follow: xid('follow'),
  reset: xid('reset'),
  loadPreset: xid('load-preset'),
  bloom: xid('bloom'),
  curve: xid('curve'),
  curveLine: xid('curve-line'),
  loadFold: xid('fold-load'),
  imperfFold: xid('fold-imperf'),
});

/** The range of the tube number, `{ min, max }`: the host's, or what the stage takes. */
export const numberRange = (tb) => ({
  min: tb?.ranges?.number?.min ?? 0, max: tb?.ranges?.number?.max ?? 65535,
});

/** What a typed tube number is: the whole number it spells, or the words that refuse it (not a
 * whole number, or outside the range). Returns `{ n }` or `{ why }`. */
export function readNumber(tb, text) {
  const { min, max } = numberRange(tb);
  const typed = String(text).trim();
  const n = /^\d{1,9}$/.test(typed) ? Number(typed) : NaN;
  const whole = Number.isInteger(n) && n >= min && n <= max;
  return whole ? { n } : { why: WORDS.numberRefusal(min, max) };
}

/** The id of the slider of the knob `name`, and of its value. */
export const knobId = (name) => xid(`knob-${name}`);
export const valueId = (name) => xid(`value-${name}`);

/** The knobs of the main page, then of the load fold, then of the imperfections fold. */
export const ESSENTIALS = Object.freeze(['amount', 'even', 'warmth', 'sag']);
export const LOAD_KNOBS = Object.freeze(['zout', 'zload', 'res_hz', 'peak']);
export const IMPERFECTIONS = Object.freeze(['grid', 'heat', 'mismatch', 'drift', 'noise']);

/** The knobs a slider moves on a logarithmic scale: its position runs 0 to `LOG_STEPS`. */
export const LOG_KNOBS = Object.freeze(['zload']);
export const LOG_STEPS = 1000;

/** The tab's words. */
export const WORDS = {
  on: 'On',
  off: 'Off',
  switchLabel: 'Tube stage',
  voicing: 'Voicing',
  preset: 'Preset',
  custom: 'Custom',
  voicingLabel: 'Tube voicing',
  presetLabel: 'Tube preset',
  tubes: 'Tubes',
  tubesLabel: 'Tube type',
  thisTube: 'This tube',
  roll: 'Roll a new one',
  stock: 'Back to stock values',
  follow: 'Drive follows volume',
  followOff: 'Off: the colour follows the recording.',
  followOn: 'On: the colour follows the computer\'s volume too.',
  loadFold: 'Headphone load',
  imperfFold: 'Imperfections',
  loadPreset: 'Load preset',
  loadPresetLabel: 'Headphone load preset',
  bloom: 'Bloom at the resonance',
  bloomCapped: 'held at the most the reserve allows',
  imperfNote: '100 % is what a real amp of this kind does; 0 % is none.',
  cleaner: 'cleaner',
  measured: 'as measured',
  exaggerated: 'exaggerated',
  none: 'The tube stage is not offered here.',
  noComputer: 'The computer\'s sound is not on, so there is no tube stage to set.',
  reserve: (db) => `The whole chain plays ${fixedEven(db, 1)} dB lower while the tube stage is set up, on or off: room for its peaks, so nothing clips and on and off compare at one level.`,
  numberLabel: 'Tube number',
  numberRefusal: (min, max) => `The tube number is a whole number from ${min} to ${max}.`,
  bloomText: (db) => `${db > 0 ? '+' : ''}${dbText(db)} dB`,
  amp: (text) => `amp ${text}`,
  bloomAt: (text, hz) => `bloom ${text} at ${hz} Hz`,
  curveLabel: 'Level by frequency through the amp\'s output into the headphone, 20 Hz to 20 kHz',
  curveKey: (lo, hi) => `0 dB dashed \u00b7 ${dbText(lo)} to +${dbText(hi)} dB`,
};

/** `value` to `digits` decimals with a tie rounded away from zero, as the host writes it: the
 * magnitude is scaled, rounded and scaled back, so a negative tie goes the way a positive one does. */
const awayFromZero = (value, digits) => {
  const scale = 10 ** digits;
  return Math.sign(value) * (Math.round(Math.abs(value) * scale) / scale);
};

/** A knob's value in words, as the host's table for the knob says (`ranges[name]`: `unit`,
 * `unit_apart`, `signed`, `zero`, `places`): `+3 dB`, `50 %`, `30 \u03a9`, `70 Hz`, `1.5\u00d7`; a
 * knob that says a word at zero (the noise floor's `off`) says it, and a zero or a value that
 * rounds to zero has no sign. */
export function valueWords(tb, name, value) {
  const range = rangeOf(tb, name);
  if (!range || range.unit === undefined || !Number.isFinite(value)) return '';
  const at = awayFromZero(value, 4);
  if (range.zero && at === 0) return range.zero;
  const tenth = awayFromZero(at, 1);
  let digits = 0;
  if (range.places === 'tenth') digits = 1;
  else if (range.places === 'either') digits = !Number.isInteger(at) && tenth !== 0 ? 1 : 0;
  const magnitude = Math.abs(awayFromZero(at, digits)).toFixed(digits);
  let sign = '';
  if (range.signed && Number(magnitude) !== 0) sign = at < 0 ? '\u2212' : '+';
  return `${sign}${magnitude}${range.unit_apart ? ' ' : ''}${range.unit}`;
}

/** The view `tb` with what has been asked (`asked`: the fields of the writes not yet answered)
 * laid over it, so a change shows at once. A voicing asked marks its choice; the voicing's own
 * knobs are the host's to answer. */
export function shownView(tb, asked = {}) {
  if (!tb) return tb;
  const out = { ...tb, values: { ...tb.values } };
  if (typeof asked.on === 'boolean') out.on = asked.on;
  if (typeof asked.drive_follows_volume === 'boolean') {
    out.drive_follows_volume = asked.drive_follows_volume;
  }
  if (typeof asked.voicing === 'string' && asked.voicing !== tb.voicing) {
    out.voicing = asked.voicing;
    out.voicings = tb.voicings.map((one) => ({ ...one, on: one.word === asked.voicing }));
  }
  for (const name of Object.keys(tb.values)) {
    if (Number.isFinite(asked[name])) out.values[name] = asked[name];
  }
  return out;
}

/** The choice of `list` that is in play, or `undefined`. */
export const chosen = (list) => (list ?? []).find((one) => one.on);

/** The range of the knob `name`, `{ min, max, step }`, or `null`. */
export const rangeOf = (tb, name) => tb?.ranges?.[name] ?? null;

/** The slider position of `value` for the knob `name`: the value itself, or on a log scale
 * the position `0..LOG_STEPS` of it. */
export function positionOf(tb, name, value) {
  const range = rangeOf(tb, name);
  if (!range || !LOG_KNOBS.includes(name)) return value;
  const held = Math.min(Math.max(value, range.min), range.max);
  return Math.round((LOG_STEPS * Math.log(held / range.min)) / Math.log(range.max / range.min));
}

/** The value of the knob `name` for the slider position `at` (the inverse of `positionOf`), held
 * to the range and to three figures on the log scale (a step is about 0.55 %). */
export function valueAt(tb, name, at) {
  const range = rangeOf(tb, name);
  if (!range || !LOG_KNOBS.includes(name)) return at;
  const raw = range.min * (range.max / range.min) ** (at / LOG_STEPS);
  return Math.min(Math.max(Number(raw.toPrecision(3)), range.min), range.max);
}

/** The header's switch: a button that is a switch, with the state in words beside it. */
export function switchHtml(tb) {
  if (!tb) return '';
  const on = tb.on === true;
  return `<button type="button" class="fpx-switch${on ? ' on' : ''}" role="switch"`
    + `${attr('id', IDS.switch)}${attr('aria-checked', String(on))}`
    + `${attr('aria-label', WORDS.switchLabel)}`
    + ` data-act="on"><span class="fpx-switch-track" aria-hidden="true">`
    + '<span class="fpx-switch-knob"></span></span>'
    + `<span class="fpx-switch-words">${esc(on ? WORDS.on : WORDS.off)}</span></button>`;
}

/** One slider row: the label, the slider and the value in words. */
function sliderRow(tb, name) {
  const range = rangeOf(tb, name);
  const value = tb.values[name];
  const label = range?.label ?? name;
  const text = valueWords(tb, name, value);
  if (!range || !Number.isFinite(value)) {
    return `<div class="fpl-row"><span class="fpx-label">${esc(label)}</span><span></span>`
      + `<span class="fpl-val" id="${valueId(name)}">${esc(text)}</span></div>`;
  }
  const [min, max, step] = LOG_KNOBS.includes(name)
    ? [0, LOG_STEPS, 1] : [range.min, range.max, range.step];
  return `<div class="fpl-row"><label class="fpx-label" for="${knobId(name)}">${esc(label)}</label>`
    + `<input type="range"${attr('id', knobId(name))}${attr('data-knob', name)}`
    + ` min="${min}" max="${max}" step="${step}" value="${positionOf(tb, name, value)}"`
    + `${attr('aria-valuetext', text)}>`
    + `<span class="fpl-val" id="${valueId(name)}">${esc(text)}</span></div>`;
}

/** The slider thumb's width in px (frame.css): its centre travels the track less one thumb. */
export const THUMB = 22;

/** The left edge of the mark at `at` percent of the track, as the thumb's centre travels it. */
export const markLeft = (at) => `calc(${at.toFixed(2)}% + ${((0.5 - at / 100) * THUMB).toFixed(2)}px)`;

/** The three words under Amount: the first at the start, the last at the end, and "as measured"
 * over 0 dB (`data-at`, its percent of the range: wire.js puts it where the thumb's centre is at
 * 0 dB; the page's CSP allows no style attribute). */
function scaleHtml(tb) {
  const range = rangeOf(tb, 'amount');
  if (!range) return '';
  const at = (100 * (0 - range.min)) / (range.max - range.min);
  return '<div class="fpt-scale" aria-hidden="true"><span></span><div>'
    + `<b class="fpt-start">${esc(WORDS.cleaner)}</b>`
    + `<b class="fpt-mid" data-at="${at.toFixed(2)}">${esc(WORDS.measured)}</b>`
    + `<b class="fpt-end">${esc(WORDS.exaggerated)}</b></div><span></span></div>`;
}

/** A menu field: a label over a button that opens the list. */
function menuField({
  id, label, text, act, custom = false,
}) {
  return `<div class="fpx-field"><span class="fpx-label" id="${id}-label">${esc(label)}</span>`
    + `<button type="button" class="fi-btn fpx-menu${custom ? ' fpx-custom' : ''}"${attr('id', id)}`
    + ` data-act="${act}" aria-haspopup="listbox"${attr('aria-labelledby', `${id}-label ${id}`)}`
    + `>${esc(text)}</button></div>`;
}

/** The load's curve: the host's `[Hz, dB]` points on the 20 Hz to 20 kHz log axis, the 0 dB line
 * dashed. Nothing without a curve. */
const CURVE_W = 300;
const CURVE_H = 120;
const curveX = (hz, lo, hi) => (CURVE_W * Math.log(hz / lo)) / Math.log(hi / lo);
/** The height of `db` in a curve drawn over the host's `[low, high]` range (`tb.curve_db`). */
const curveY = (db, [low, high]) => ((high - Math.min(Math.max(db, low), high))
  / (high - low)) * CURVE_H;

/** The path of the curve of `tb`, or `''`. */
export function curveD(tb) {
  const points = tb?.curve ?? [];
  if (points.length < 2) return '';
  const lo = points[0][0];
  const hi = points.at(-1)[0];
  return points.map(([hz, db], i) => `${i === 0 ? 'M' : 'L'}${fixedEven(curveX(hz, lo, hi), 1)} ${fixedEven(curveY(db, tb.curve_db), 1)}`).join('');
}

/** The picture of the load's curve. */
export function curveHtml(tb) {
  const d = curveD(tb);
  if (!d) return '';
  const zero = fixedEven(curveY(0, tb.curve_db), 1);
  return `<figure class="fpx-picture fpt-curve"${attr('id', IDS.curve)}>`
    + `<div class="fp-graph fpx-plot" role="img"${attr('aria-label', WORDS.curveLabel)}>`
    + `<svg class="fpx-svg" viewBox="0 0 ${CURVE_W} ${CURVE_H}" aria-hidden="true">`
    + `<path class="fpx-cross" d="M0 ${zero}H${CURVE_W}"/>`
    + `<path class="fpx-same"${attr('id', IDS.curveLine)}${attr('d', d)}/></svg></div>`
    + '<div class="fpx-axis" aria-hidden="true"><span>20 Hz</span>'
    + `<span>${esc(WORDS.curveKey(...tb.curve_db))}</span><span>20 kHz</span></div></figure>`;
}

/** The bloom in words. */
export const bloomWords = (tb) => `${WORDS.bloomText(tb.bloom_db)}${tb.bloom_capped ? `, ${WORDS.bloomCapped}` : ''}`;

/** What the Headphone load fold's summary says: the headphone, the amp's output and the bloom
 * (`300 \u03a9 \u00b7 amp 30 \u03a9 \u00b7 bloom +1.4 dB at 70 Hz`). */
export function loadWords(tb) {
  const hz = Math.round(tb.values.res_hz);
  return [
    valueWords(tb, 'zload', tb.values.zload), WORDS.amp(valueWords(tb, 'zout', tb.values.zout)),
    WORDS.bloomAt(WORDS.bloomText(tb.bloom_db), hz),
  ].map((part) => part.replace(/ /g, '\u00a0')).join(' \u00b7 ');
}

/** What the Imperfections fold's summary says: the host's words for the state (`imperf_words`). */
export const imperfWords = (tb) => tb.imperf_words ?? '';

/** The whole tab. `m` is `{ tb, refusal, computer, folds }`: the view as shown (`shownView`; none
 * when the host offers no tube stage), the words of the last refusal, whether the computer is
 * there and which folds are open (`{ load, imperf }`). */
export function pageHtml({
  tb, refusal = null, computer = true, folds = {},
}) {
  if (!computer) return `<p class="fp-note" id="${IDS.page}">${esc(WORDS.noComputer)}</p>`;
  if (!tb) return `<p class="fp-note" id="${IDS.page}">${esc(WORDS.none)}</p>`;
  const voicing = chosen(tb.voicings);
  const loadPreset = chosen(tb.load_presets);
  const tubeType = chosen(tb.tubes);
  let out = `<div class="fpl fpt${tb.on === true ? '' : ' fpt-off'}" id="${IDS.page}">`;
  if (refusal) out += `<p class="fp-note fp-failed" role="alert" id="${IDS.words}">${esc(refusal)}</p>`;
  if (tb.note) out += `<p class="fp-note fpt-status" role="status">${esc(tb.note)}</p>`;
  out += `<p class="fp-note fpt-reserve">${esc(WORDS.reserve(tb.reserve_note_db))}</p>`;
  out += `<div class="fpx-pair">${menuField({
    id: IDS.voicing, label: WORDS.voicing, text: voicing?.name ?? tb.voicing, act: 'voicing',
  })}${menuField({
    id: IDS.preset, label: WORDS.preset, text: tb.preset_name ?? WORDS.custom, act: 'preset',
    custom: !tb.preset_name,
  })}</div>`;
  out += `<div class="fpx-pair">${menuField({
    id: IDS.tube, label: WORDS.tubes, text: tubeType?.name ?? '', act: 'tube',
  })}<div class="fpx-field"><span class="fpx-label" id="${IDS.number}-label">${esc(WORDS.thisTube)}</span>`
    + '<div class="fpt-roll">'
    + '<input type="text" class="fi-input fpt-no" inputmode="numeric" autocomplete="off"'
    + ` spellcheck="false" size="5" maxlength="9"${attr('id', IDS.number)}`
    + `${attr('aria-label', WORDS.numberLabel)}`
    + `${attr('value', String(tb.values.number))}>`
    + `<button type="button" class="fi-btn"${attr('id', IDS.roll)} data-act="roll"`
    + `>${esc(WORDS.roll)}</button></div></div></div>`;
  out += sliderRow(tb, 'amount') + scaleHtml(tb);
  out += '<div class="fpt-follow">'
    + `<span class="fp-note">${esc(tb.drive_follows_volume ? WORDS.followOn : WORDS.followOff)}</span>`
    + `<button type="button" class="fpx-switch${tb.drive_follows_volume ? ' on' : ''}" role="switch"`
    + `${attr('id', IDS.follow)}${attr('aria-checked', String(tb.drive_follows_volume === true))}`
    + ` data-act="follow"><span class="fpx-switch-track" aria-hidden="true">`
    + '<span class="fpx-switch-knob"></span></span>'
    + `<span class="fpx-switch-words">${esc(WORDS.follow)}</span></button></div>`;
  out += ESSENTIALS.filter((name) => name !== 'amount').map((name) => sliderRow(tb, name)).join('');
  out += `<div><button type="button" class="fi-btn"${attr('id', IDS.reset)} data-act="reset"`
    + `>${esc(WORDS.stock)}</button></div>`;
  out += `<details class="fpe-group fpt-fold"${attr('id', IDS.loadFold)}${folds.load ? ' open' : ''}>`
    + `<summary class="fpe-group-name">${esc(WORDS.loadFold)}`
    + `<small id="${IDS.bloom}-sum">${esc(loadWords(tb))}</small></summary><div class="fpt-body">`
    + curveHtml(tb)
    + `<div class="fpx-pair">${menuField({
      id: IDS.loadPreset, label: WORDS.loadPreset, text: loadPreset?.name ?? WORDS.custom,
      act: 'load-preset', custom: !loadPreset,
    })}<div class="fpx-field"><span class="fpx-label">${esc(WORDS.bloom)}</span>`
    + `<span class="fpt-bloom" id="${IDS.bloom}">${esc(bloomWords(tb))}</span></div></div>`
    + `${LOAD_KNOBS.map((name) => sliderRow(tb, name)).join('')}</div></details>`;
  out += `<details class="fpe-group fpt-fold"${attr('id', IDS.imperfFold)}${folds.imperf ? ' open' : ''}>`
    + `<summary class="fpe-group-name">${esc(WORDS.imperfFold)}`
    + `<small>${esc(imperfWords(tb))}</small></summary>`
    + `<div class="fpt-body"><p class="fp-note">${esc(WORDS.imperfNote)}</p>`
    + `${IMPERFECTIONS.map((name) => sliderRow(tb, name)).join('')}</div></details></div>`;
  return out;
}

/** The options of a menu: the choices of the view, the one in play marked. */
export const options = (list) => (list ?? []).map((one) => ({
  value: one.word, text: one.name, on: one.on === true,
}));
