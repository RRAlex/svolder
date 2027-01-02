// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// `svolder-faceplate-card`: one DAC or amplifier. A header (name, firmware and rate, link), the
// volume dial beside the Mute and Phase invert keys and three readouts, the input and preset chips,
// and a one-line link strip. The dial turns from its ring with a mouse, from its dot with a finger,
// and writes ONE `number.set_value` when a gesture ends; a cancelled one writes nothing.
import {
  SvolderCard, esc, fmt, snap, numberOf, selectOf, switchOf, ageWord, firstId, register, noValue, wordOf,
} from './shared.js';

const A0 = 135; // the dial's sweep starts here (degrees, clockwise from east) and runs 270
const SWEEP = 270;
const polar = (a, r) => [50 + r * Math.cos((a * Math.PI) / 180), 50 + r * Math.sin((a * Math.PI) / 180)];
const arc = (a0, a1, r) => {
  const [x0, y0] = polar(a0, r);
  const [x1, y1] = polar(a1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

/** How long what the dial wrote counts, while Home Assistant has not caught up with it. */
const MEMORY_MS = 3000;
/** How far above the state arrow presses may build: the device's steps are at most 3 dB apart. */
const AHEAD_DB = 3;
/** How close to what was written a new state is to count as showing it: just under half a key press. */
const SHOWN_DB = 0.37;
/** How near the dot a finger starts a turn, in pixels. */
const REACH_PX = 24;
/** The ring, as parts of the arc's radius: a mouse turns from here, and the middle adds no turn. */
const INNER = 0.6;
const OUTER = 1.2;

/** A point as seen from the dial's centre, in arc radii (the arc's 40 of the viewBox's 100). */
function offset(dial, x, y) {
  const r = dial.getBoundingClientRect();
  const unit = Math.min(r.width, r.height) * 0.4;
  return [(x - (r.left + r.width / 2)) / unit, (y - (r.top + r.height / 2)) / unit];
}
const reach = (dial, x, y) => Math.hypot(...offset(dial, x, y));

/** The angle of such a point, in degrees clockwise from east. */
const degrees = ([x, y]) => (Math.atan2(y, x) * 180) / Math.PI;

/** Whether the straight way from `a` to `b` (both seen from the centre) passes through the middle. */
function crosses([ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy) < INNER;
}

/**
 * Whether a press starts a turn: a mouse anywhere on the ring; a finger or a pen only by the dot, so
 * a page swipe over the rest of the dial scrolls.
 */
function grabs(dial, x, y, touch) {
  if (!touch) {
    const d = reach(dial, x, y);
    return d >= INNER && d <= OUTER;
  }
  const r = dial.getBoundingClientRect();
  const dot = dial.querySelector('.dot');
  const unit = Math.min(r.width, r.height) / 100;
  const at = (name, mid) => mid + (Number(dot.getAttribute(name)) - 50) * unit;
  return Math.hypot(x - at('cx', r.left + r.width / 2), y - at('cy', r.top + r.height / 2)) <= REACH_PX;
}

const CSS = `
.fp { display: grid; grid-template-columns: minmax(0, 170px) minmax(0, 1fr); gap: 10px; align-items: center; margin: 0 0 10px; }
.dial { touch-action: manipulation; display: block; width: 100%; height: auto; }
.dial .ring, .dial .trk, .dial .val, .dial .dot { cursor: grab; }
.dial .ring { fill: none; stroke: transparent; stroke-width: 24; }
.dial:focus-visible { outline: 2px solid var(--sv-on); border-radius: 50%; }
.dial.ro * { cursor: default; }
.dial .trk { fill: none; stroke: var(--sv-line); stroke-width: 6; stroke-linecap: round; }
.dial .val { fill: none; stroke: var(--sv-on); stroke-width: 6; stroke-linecap: round; }
.dial .dot { fill: var(--sv-text); }
.dial .db { fill: var(--sv-text); font: 500 12.5px var(--sv-font); text-anchor: middle; }
.ctl { display: grid; gap: 7px; align-content: center; }
.keys { display: flex; flex-wrap: wrap; gap: 6px; }
.rw b.bad { color: var(--sv-warn); }
.pr { display: grid; gap: 8px; margin: 0 0 10px; grid-template-columns: 1fr; }
@container (min-width: 460px) { .pr { grid-template-columns: auto 1fr; gap: 18px; } }
.bal { align-items: center; display: grid; grid-template-columns: auto minmax(0, 1fr) 3.5em; gap: 8px; }
.bal input { width: 100%; min-width: 0; accent-color: var(--sv-on); margin: 0; }
.bal b { text-align: right; }
.strip { display: flex; align-items: center; gap: 10px; border-top: 1px solid var(--sv-line); padding-top: 8px;
  color: var(--sv-dim); font-size: 11.5px; }
.strip b { color: var(--sv-text); font-weight: 500; }
`;

export class SvolderFaceplateCard extends SvolderCard {
  check(config) {
    if (!config.entities || typeof config.entities !== 'object') throw new Error('svolder-faceplate-card: entities is needed');
    return config;
  }

  static getStubConfig(hass) {
    const pick = (re) => firstId(hass, re);
    const entities = {
      volume: pick(/^number\..*_volume$/) || pick(/^sensor\..*_volume$/),
      mute: pick(/^(switch|binary_sensor)\..*_mute$/),
      phase: pick(/^(switch|binary_sensor)\..*_phase_invert$/),
      input: pick(/^(select|sensor)\..*_input$/),
      link: pick(/^binary_sensor\..*_link$/),
    };
    for (const k of Object.keys(entities)) if (!entities[k]) delete entities[k];
    return { type: 'custom:svolder-faceplate-card', name: 'DAC', entities };
  }

  read() {
    const E = this._cfg.entities;
    const h = this._hass;
    const text = (id) => (id && h.states[id] ? h.states[id] : null);
    const value = (st) => (st && !noValue(st.state) ? st : null);
    const vol = numberOf(h, E.volume, { min: -96.33, max: 0, step: 0.334 });
    const link = switchOf(h, E.link);
    const sig = text(E.signal);
    const rate = text(E.sample_rate);
    const fw = text(E.firmware);
    const withUnit = (st) => (st ? `${st.state}${st.attributes && st.attributes.unit_of_measurement
      && !String(st.state).includes(st.attributes.unit_of_measurement) ? ` ${st.attributes.unit_of_measurement}` : ''}` : '');
    return {
      name: this._cfg.name || (E.volume && h.states[E.volume] && (h.states[E.volume].attributes || {}).device_name) || 'Device',
      fw: value(fw) ? fw.state : '', rate: withUnit(value(rate)), rateAway: !!rate && !value(rate),
      link: link && (link.known ? (link.on ? 'connected' : 'not connected') : 'unavailable'),
      linkOn: !!(link && link.on),
      vol: vol && { ...vol, value: Number.isFinite(vol.value) ? vol.value : null },
      mute: switchOf(h, E.mute), phase: switchOf(h, E.phase),
      spdif: switchOf(h, E.spdif), usb: switchOf(h, E.usb), usb1: switchOf(h, E.usb1), usb2: switchOf(h, E.usb2),
      balance: numberOf(h, E.balance, { min: -127, max: 127, step: 1 }),
      input: selectOf(h, E.input), preset: selectOf(h, E.preset),
      sig: sig ? { text: value(sig) ? withUnit(sig) : '—', age: value(sig) ? ageWord(sig) : '' } : null,
    };
  }

  /** The link age ticks on its own: it is written into the strip, never a reason to rebuild the card. */
  signature(m) { return JSON.stringify({ ...m, sig: m.sig && { text: m.sig.text } }); }

  patch(m) {
    const age = this.shadowRoot.querySelector('.strip .age');
    if (age && m.sig && age.textContent !== m.sig.age) age.textContent = m.sig.age;
  }

  paint(m) {
    const word = (sw, yes, no) => (sw ? (sw.known ? (sw.on ? yes : no) : '—') : null);
    const rows = [['Sample rate', m.rate || (m.rateAway ? '—' : null)], ['S/PDIF', word(m.spdif, 'locked', 'unlocked')],
      ['USB', word(m.usb, 'connected', 'not connected')], ['USB 1', word(m.usb1, 'connected', 'not connected')], ['USB 2', word(m.usb2, 'connected', 'not connected')]]
      .filter(([, v]) => v);
    const key = (label, sw, field) => (sw ? `<button type="button" class="key" data-key="${field}" aria-pressed="${sw.on}"${
      sw.writable && sw.known ? '' : ' disabled'}>${esc(label)}</button>` : '');
    const chips = (label, sel, field) => (sel ? `<div><div class="leg">${esc(label)}</div><div class="chips" data-group="${field}">${
      (sel.options.length ? sel.options : [wordOf(sel.state)]).map((o) => `<button type="button" class="chip" data-option="${esc(o)}" aria-pressed="${
        o === sel.state}"${sel.writable && !sel.away ? '' : ' disabled'}>${esc(o)}</button>`).join('')}</div></div>` : '');
    const dial = m.vol ? this.dialSvg(m.vol) : '';
    const sub = [m.fw ? `fw ${m.fw}` : '', m.rate].filter(Boolean).join(' · ');
    const root = this.draw(`
      <div class="head"><span class="nm">${esc(m.name)}</span><span class="sub">${esc(sub)}</span>${m.link ? `<span class="link sp"><i class="lamp ${
        m.linkOn ? 'ok' : 'warn'}"></i>${esc(m.link)}</span>` : ''}</div>
      <div class="fp">${dial}<div class="ctl"><div class="keys">${key('Mute', m.mute, 'mute')}${key('Phase invert', m.phase, 'phase')}</div>${
        rows.map(([k, v]) => `<div class="rw"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}${this.balanceRow(m.balance)}</div></div>
      ${m.input || m.preset ? `<div class="pr">${chips('Input', m.input, 'input')}${chips('Preset', m.preset, 'preset')}</div>` : ''}
      ${m.sig ? `<div class="strip"><span>Link <b>${esc(m.sig.text)}</b></span><span class="sp age">${esc(m.sig.age)}</span></div>` : ''}`, CSS);
    this.bind(root, m);
  }

  balanceRow(b) {
    if (!b) return '';
    const have = Number.isFinite(b.value);
    // a sensor, or an entity naming no range, has no honest thumb position: a readout line instead
    if (!b.writable || !b.bounded) return `<div class="rw"><span>Balance</span><b>${have ? esc(fmt(b.value, 0).replace('−', '-')) : '—'}</b></div>`;
    return `<div class="rw bal"><span>Balance</span><input type="range" data-balance aria-label="Balance" min="${b.min}" max="${b.max}" step="${b.step}" value="${
      have ? b.value : (b.min + b.max) / 2}"${b.writable && have ? '' : ' disabled'}><b>${have ? esc(fmt(b.value, 0).replace('−', '-')) : '—'}</b></div>`;
  }

  dialSvg(v) {
    const have = v.value !== null;
    // a volume sensor that names no range gets no arc: the range would be a guess
    const frac = have && v.bounded ? (v.value - v.min) / (v.max - v.min) : 0;
    const a1 = A0 + SWEEP * Math.min(1, Math.max(0, frac));
    const [dx, dy] = polar(a1, 40);
    const label = have ? `${fmt(v.value)} dB` : '—';
    return `<svg class="dial${v.writable && have ? '' : ' ro'}" viewBox="0 0 100 100" role="slider" aria-label="Volume" tabindex="0"
      aria-valuemin="${v.min}" aria-valuemax="${v.max}" aria-valuenow="${have ? v.value : ''}" aria-valuetext="${esc(label)}"${
  v.writable ? '' : ' aria-readonly="true"'}><circle class="ring" cx="50" cy="50" r="36"/><path class="trk" d="${arc(A0, A0 + SWEEP, 40)}"/><path class="val" d="${
  have && frac > 0 ? arc(A0, a1, 40) : ''}"/><circle class="dot" cx="${dx.toFixed(2)}" cy="${dy.toFixed(2)}" r="${have && v.bounded ? 3.2 : 0}"/>
      <text class="db" x="50" y="53">${esc(label)}</text></svg>`;
  }

  bind(root, m) {
    for (const b of root.querySelectorAll('[data-key]')) {
      b.addEventListener('click', () => {
        const sw = m[b.dataset.key];
        if (!sw.writable || !sw.known) return;
        this.call('switch', sw.on ? 'turn_off' : 'turn_on', { entity_id: sw.id });
      });
    }
    for (const b of root.querySelectorAll('[data-option]')) {
      b.addEventListener('click', () => {
        const sel = m[b.parentElement.dataset.group];
        if (sel.writable && !sel.away && b.dataset.option !== sel.state) this.call('select', 'select_option', { entity_id: sel.id, option: b.dataset.option });
      });
    }
    const bal = root.querySelector('[data-balance]');
    if (bal && m.balance && m.balance.writable) {
      this.bindBalance(bal, m.balance);
    }
    const dial = root.querySelector('.dial');
    if (dial && m.vol && m.vol.writable && m.vol.value !== null) this.bindDial(dial, m.vol);
  }

  /** The slider previews while it moves and writes ONE value when it is let go. */
  bindBalance(input, bal) {
    const readout = input.parentElement.querySelector('b');
    let held = false;
    // the hold ends one tick after the gesture does, so a `change` that follows pointerup still writes first
    const end = () => setTimeout(() => { if (held) { held = false; this.release(); } }, 0);
    input.addEventListener('input', () => {
      if (!held) { held = true; this.hold(); }
      readout.textContent = String(Math.round(Number(input.value)));
    });
    input.addEventListener('change', () => {
      const value = Number(input.value);
      if (value !== bal.value) { this.unsure(); this.call('number', 'set_value', { entity_id: bal.id, value }); }
      end();
    });
    for (const type of ['pointerup', 'keyup', 'blur']) input.addEventListener(type, end);
    // a cancelled drag was not let go: the slider goes back to what is set
    input.addEventListener('pointercancel', () => { if (held) { this.stale(); this._dirty = true; } end(); });
  }

  /** A new state at what was written ends the memory of it: what follows is another hand's. */
  refresh() {
    const w = this._wrote;
    const read = w && this._hass && numberOf(this._hass, w.id);
    if (read && read.value !== w.before && Math.abs(read.value - w.value) <= SHOWN_DB) this._wrote = null;
    super.refresh();
  }

  /**
   * What a gesture starts from: the state, or what this card wrote and Home Assistant has not shown
   * yet. A drag, a Page key and a key down start from the lower of the two (`low`). An arrow up
   * (`high`) goes on from what earlier arrows wrote while the state is still the one they were
   * written over, so presses add up where one is finer than the device's step; never more than
   * `AHEAD_DB` above the state.
   */
  levels(vol) {
    const read = numberOf(this._hass, vol.id);
    const state = read && Number.isFinite(read.value) ? read.value : vol.value;
    const w = this._wrote;
    if (!w || w.id !== vol.id || Date.now() - w.at >= MEMORY_MS) return { low: state, high: state };
    const low = Math.min(state, w.value);
    const unseen = w.arrows && w.over === this._hass.states[vol.id];
    return { low, high: unseen ? Math.min(w.value, state + AHEAD_DB) : low };
  }

  /**
   * A drag turns the dial relative to where the pointer went down (a tap changes nothing); the one
   * write comes on release. A press that does not grab the dial is left to the page.
   */
  bindDial(dial, vol) {
    const rawStep = (vol.max - vol.min) / 127;
    const step = Math.max(vol.step, rawStep > 0 ? Math.min(rawStep, vol.step * 4) : vol.step);
    let start = null;
    let now = vol.value;
    const show = () => {
      const frac = (now - vol.min) / (vol.max - vol.min);
      const a1 = A0 + SWEEP * frac;
      const [dx, dy] = polar(a1, 40);
      dial.querySelector('.val').setAttribute('d', frac > 0 ? arc(A0, a1, 40) : '');
      dial.querySelector('.dot').setAttribute('cx', dx.toFixed(2));
      dial.querySelector('.dot').setAttribute('cy', dy.toFixed(2));
      dial.querySelector('.db').textContent = `${fmt(now)} dB`;
      dial.setAttribute('aria-valuenow', now);
      dial.setAttribute('aria-valuetext', `${fmt(now)} dB`);
    };
    /** `from` turned by `by` dB: on the dial's grid, but never past what was asked upward, nor the other way. */
    const land = (from, by) => {
      const near = snap(from + by, vol.min, vol.max, step);
      return by < 0 ? Math.min(from, near) : Math.min(Math.max(from, near), snap(from + by, vol.min, vol.max, 0));
    };
    /**
     * Turns by the step from the pointer's last place to this one. A step through the middle swings
     * the angle half round and adds nothing. From ring to ring it can also be a quick turn of which
     * only the ends arrived: one that went down counts, one that seems to go up may have come down
     * the long way. What went down without counting is owed: a turn up pays it back before it adds.
     */
    const follow = (e) => {
      const was = start.at;
      const here = offset(dial, e.clientX, e.clientY);
      const by = wrap(degrees(here) - degrees(was));
      const ends = Math.hypot(...was) >= INNER && Math.hypot(...here) >= INNER;
      start.at = here;
      if (crosses(was, here) && !(ends && by < 0)) {
        if (by < 0) start.owed -= by;
        else if (ends) start.owed += 360 - by;
        return;
      }
      const paid = Math.min(start.owed, Math.max(0, by));
      start.owed -= paid;
      start.turned += by - paid;
    };
    const begin = () => {
      this.hold();
      start = { ...this.levels(vol), over: this._hass.states[vol.id] };
    };
    const other = (e) => start && start.pointer !== undefined && e.pointerId !== start.pointer;
    const finish = () => {
      if (!start) return;
      const { from, over, arrows } = start;
      const delta = from === undefined ? 0 : now - from;
      start = null;
      this.stale();
      if (delta) {
        const state = this._hass.states[vol.id];
        const read = numberOf(this._hass, vol.id);
        // another hand may have turned it down during the hold: the turn applies to where it is now
        const base = state !== over && read && read.value < from ? read.value : from;
        const value = base === from ? now : land(base, delta);
        if (value !== base) {
          this._wrote = { id: vol.id, value, over: state, before: read && read.value, arrows: !!arrows, at: Date.now() };
          this.call('number', 'set_value', { entity_id: vol.id, value });
        }
      }
      this.release();
    };
    const abandon = () => {
      start = null;
      this.stale();
      this.release();
      this.refresh();
    };
    // the page scrolls from anywhere but the dot
    dial.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (grabs(dial, t.clientX, t.clientY, true)) e.preventDefault();
    }, { passive: false });
    dial.addEventListener('pointerdown', (e) => {
      const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
      if (start || !grabs(dial, e.clientX, e.clientY, touch)) return;
      begin();
      Object.assign(start, { pointer: e.pointerId ?? null, at: offset(dial, e.clientX, e.clientY), turned: 0, owed: 0 });
      if (dial.setPointerCapture && e.pointerId !== undefined) { try { dial.setPointerCapture(e.pointerId); } catch { /* none */ } }
      e.preventDefault();
    });
    dial.addEventListener('pointermove', (e) => {
      if (!start || !start.at || other(e)) return;
      // a busy page gets many steps as one event; the list of them is there only on a secure (https) page
      for (const p of [...(e.getCoalescedEvents ? e.getCoalescedEvents() : []), e]) follow(p);
      start.from = start.low;
      now = land(start.from, (start.turned / SWEEP) * (vol.max - vol.min));
      show();
    });
    dial.addEventListener('pointerup', (e) => { if (!other(e)) finish(); });
    dial.addEventListener('pointercancel', (e) => { if (start && !other(e)) abandon(); });
    dial.addEventListener('keydown', (e) => {
      // End (the loudest value) is left out on purpose: no single key press should write 0 dB
      const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10, Home: -1e6 }[e.key];
      if (!d) return;
      if (!start) { begin(); start.arrows = e.key.startsWith('Arrow'); }
      if (start.from === undefined) { start.from = d < 0 || !start.arrows ? start.low : start.high; now = start.from; }
      now = snap(now + d * step, vol.min, vol.max, step);
      show();
      e.preventDefault();
    });
    dial.addEventListener('keyup', (e) => { if (/^(Arrow|Page|Home)/.test(e.key)) finish(); });
    // a key held as the focus leaves is written; a pointer still down was not let go
    dial.addEventListener('blur', () => {
      if (!start) return;
      if (start.pointer === undefined) finish();
      else abandon();
    });
  }

  getCardSize() { return 6; }
}

register('svolder-faceplate-card', SvolderFaceplateCard, 'svolder faceplate', 'One DAC or amplifier: volume dial, keys, inputs, presets, link.');
