# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The Sound popup's Tube tab (core/popups/tube/, the tabs of core/popups/sound/) in a browser, in every
theme: what no node harness can see. The EQ library tab's logic is eq_library.py's, the Crossfeed tab's
is crossfeed_popup.py's; popups.py holds the frame. The daemon's tube stage is the page's own for the
first cases: the check lays a tube view over the host model and answers `api/v1/host/tube` in the page
(as the host's contract says), so what is checked is the page; `real_daemon` is the same tab over the
daemon's own view and route.
Per theme:
  the_menu_row_opens_sound_and_the_tab_is_last   Sound opens on the EQ library tab, the strip ends with
                                        Tube (after Virtual speakers), a real click shows the tab: the
                                        header's switch, the reserve said once, the menus, the sliders,
                                        two folds closed
  geometry_at_1280_and_390               no horizontal overflow of the page or the box, the strip and
                                        the folds inside the window, every slider's hit area and every
                                        button at least 44 px, the page behind where it was
  a_press_is_one_request_in_order        the switch, a voicing from the menu, Roll a new one and the
                                        drive switch are one request each with the stage's own words,
                                        and the page shows the view the host answers
  a_drag_is_at_most_one_request_a_frame  a real drag on Amount, and many input events inside one frame,
                                        are far fewer requests than events, the last one at the value
                                        reached, the number beside the slider follows at once
  a_key_on_a_slider_is_one_request       an arrow key is one request with the knob's step
  the_tab_is_there                       the Tube tab is in the strip (every tab click is a check line)
  the_load_fold_says_and_draws_the_load  the summary reads headphone, amp and bloom (its parts held
                                        together), the curve has the host's 61 points and the 0 dB line
  as_measured_is_over_zero_db            its centre is where the thumb's centre is at 0 dB, and the track
                                        keeps its width whatever the figure beside it says
  the_load_curve_follows_the_headphone   on the daemon's own view, the Planar load changes the curve
  the_preset_menu_reads_stock_and_custom Hybrid at its stock values reads Stock, a roll keeps it, a moved
                                        knob reads Custom
  the_folds_keep_their_state             a fold opened stays open through a change that redraws the page;
                                        the Headphone load summary shows the bloom
  the_colours_are_the_themes_tokens      the switch's `on` track is the theme's `--frame-accent`
  the_keyboard_and_escape                the arrows move between the tabs (Tube is the last), Tab stays
                                        in the popup, Escape closes an open menu first and then the popup
  real_daemon                            the tab over the daemon's own view and route: the host's own
                                        words are drawn, a key on Amount reaches the host, Roll changes
                                        the tube number, a voicing pick reaches the host
  the_tube_number_is_typed               the Tube number field: a typed number reaches the host, 70000 and
                                        abc are refused with the range, Escape puts the shown one back,
                                        leaving the field sets it, a roll redraws it
  the_typed_number_survives_a_press      a number typed with keys and no Enter, then Roll, Reset or a fold
                                        pressed: the number is sent and the press happens
  a_refresh_keeps_an_open_menu           an open Voicing menu stays open when a host refresh arrives that
                                        changes nothing the tab shows (the daemon's volume moves)
  the_words_under_amount_are_clear_at_390  on a phone the three words under Amount are 4 px or more apart
                                        and inside the track's cell
  the_strip_draws_the_tube_stop          (Signal, Ember, Paper, Night drive) with the tube loaded the strip
                                        draws a Tube stop with its level, a click on its word opens Sound on
                                        the Tube tab, and on a phone it is a 44 px target (Night drive's
                                        line is click-through under a finger) and nothing scrolls sideways
  a_guest_has_no_row_and_no_popup        on a guest's daemon: no Sound row, an open by the router draws
                                        nothing
With WEB_CHECK_SHOTS=<folder> a picture of the tab, `<theme>-tube-<wide|phone>-<on|off>.png`, is written
there.
Usage: python3 tube_popup.py chromium|firefox"""
import os
import sys
import json
import time

import common
import modal
from modal import BODY, THEMES, check, load, poll
from popups import DESK, PHONE, by_the_menu, centre, close_popup, rects

browser = modal.browser

# the host's words for the stock view (voicings, presets, the knobs' ranges with their labels and
# units, the curve's range): the file the model's own test keeps equal to what the daemon sends
with open(f'{common.REPO}/scripts/web-checks/fixtures/tube-words.json', encoding='utf-8') as _words:
    _loaded = json.load(_words)
    HOST_WORDS = json.dumps(_loaded, ensure_ascii=False)
SET_FIRST_TUBE = _loaded['tubes_by_voicing']['set'][0]['name']

# the host's view of the tube stage, as the model gives it, and the fake host that applies a change
FAKE = r"""(() => {
  const host = __HOST_WORDS__;
  const names = Object.fromEntries(host.voicings.map((one) => [one.word, one.name]));
  const tubes = Object.fromEntries(Object.entries(host.tubes_by_voicing).map(([w, list]) => [w, list.map((one) => one.name)]));
  const choice = (word, name, on) => ({ word, name, on });
  const t = window.__tb = { posts: [], rolls: 0,
    view: { on: false, loaded: false, voicing: 'otl', drive_follows_volume: false, bloom_db: 1.4, bloom_capped: false,
      reserve_db: 0, reserve_note_db: 4.5, preset_name: null, note: null, imperf_words: host.imperf_words,
      values: { amount: 0, even: 50, warmth: 0, sag: 20, zout: 30, zload: 300, res_hz: 70, peak: 1.5, grid: 100, heat: 100,
        mismatch: 100, drift: 100, noise: 0, number: 1, tube: 0 },
      ranges: host.ranges, curve_db: host.curve_db } };
  const sync = () => {
    const v = t.view;
    v.voicings = Object.keys(names).map((w) => choice(w, names[w], w === v.voicing));
    v.presets = host.presets.map((one) => choice(one.word, one.name, false));
    v.load_presets = host.load_presets.map((one) => choice(one.word, one.name,
      one.word === '300-dynamic' && v.values.zload === 300));
    const peak = Math.min(3, 420 / v.values.zload);
    v.curve = Array.from({ length: 61 }, (_, i) => { const hz = 20 * 1000 ** (i / 60);
      return [Math.round(hz * 10) / 10, Math.round(peak * Math.exp(-(Math.log(hz / v.values.res_hz) ** 2)) * 100) / 100]; });
    v.tubes = (tubes[v.voicing] ?? tubes.otl).map((n, i) => choice(String(i), n, i === v.values.tube));
  };
  sync();
  const real = window.fetch;
  const withView = (computer) => ({ ...computer, eq: { ...(computer?.eq ?? { on: true, points: [], max: 16 }), tube: t.view } });
  const answer = (status, body) => Promise.resolve({ status, ok: status < 400, json: async () => body });
  window.fetch = (path, init) => {
    if (String(path) === 'api/v1/host/tube') {
      const op = JSON.parse(init.body); t.posts.push(op);
      const v = t.view;
      if (op.kind === 'on' || op.kind === 'off') v.on = op.kind === 'on';
      if (op.kind === 'voicing') { v.voicing = op.word; v.values.tube = 0; }
      if (op.kind === 'knobs') Object.assign(v.values, op.values);
      if (op.kind === 'roll') { v.values.number += 1; t.rolls += 1; }
      if (op.kind === 'number') v.values.number = op.n;
      if (op.kind === 'drive_follows_volume') v.drive_follows_volume = op.on;
      if (op.kind === 'tube_type') v.values.tube = Number(op.word);
      if (op.kind === 'reset') Object.assign(v.values, { amount: 0, even: 50, warmth: 0, sag: 20 });
      v.loaded = true; sync();
      return answer(200, {});
    }
    if (String(path).startsWith('api/v1/host') && !String(path).includes('/', 12)) {
      return real(path, init).then(async (r) => { const j = await r.json(); return { status: r.status, ok: r.ok,
        json: async () => ({ ...j, computer: withView(j.computer) }) }; });
    }
    return real(path, init);
  };
  const emit = __core.model.emit;
  __core.model.emit = (event, data) => emit(event, event === 'host' && data?.computer ? { ...data, computer: withView(data.computer) } : data);
  __core.model.emit('host', __core.model.page().host);
  return 1; })()""".replace('__HOST_WORDS__', HOST_WORDS)

TABS = "[...document.querySelectorAll('#popup-sound .fp-tab, #popup-sound .fp-pill')]"
GEOMETRY = """(() => { const w = innerWidth;
  const inside = (q) => [...document.querySelectorAll(q)].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= w + 0.5; });
  const hit = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.height + parseFloat(s.paddingTop) * 0 + (e.type === 'range' ? parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) : 0); };
  const sliders = [...document.querySelectorAll('#popup-sound input[type=range]')].map((e) => hit(e));
  const buttons = [...document.querySelectorAll('#popup-sound .fp-page .fi-btn')].map((e) => Math.round(e.getBoundingClientRect().height));
  const strip = document.querySelector('#popup-sound .fp-tabs'), on = document.querySelector('#popup-sound .fp-tab.on');
  const shown = !strip || !on || (on.getBoundingClientRect().left >= strip.getBoundingClientRect().left - 1
    && on.getBoundingClientRect().right <= strip.getBoundingClientRect().right + 1);
  return { bar: inside('#popup-sound .fp-tabs, #popup-sound .fp-pill') && shown, body: inside('#popup-sound .fp-page *'),
    sliders, buttons, button: document.getElementById('fx-button').getBoundingClientRect().toJSON(), scroll: scrollY }; })()"""


def tab(b, which, tag=''):
    """A real click on a tab, the strip scrolled to it first as a person does on a phone. A tab that is
    not there is a failed check, not an exception; the answer is whether it was clicked."""
    there = b.page(f"!!document.getElementById('popup-sound-tab-{which}')")
    check(f'the_tab_is_there {tag}: the tab {which} is in the Sound popup\'s strip', there is True, there)
    if there is not True:
        return False
    b.page(f"(document.getElementById('popup-sound-tab-{which}').scrollIntoView({{ inline: 'center', block: 'nearest' }}), 1)")
    time.sleep(0.2)
    b.click(*centre(b, f'#popup-sound-tab-{which}'))
    time.sleep(0.4)
    return True


def press(b, selector):
    """A real click on `selector`, its place scrolled into the popup's view first as a person does."""
    b.page(f"(document.querySelector({selector!r}).scrollIntoView({{ block: 'center' }}), 1)")
    time.sleep(0.2)
    b.click(*centre(b, selector))


def page_of(b):
    return b.page('__core.router.state().page')


def geometry(b, tag, state, before):
    """`before` is the page's geometry read before the popup was opened."""
    b.page(BODY)
    r = rects(b, 'sound')
    g = b.page(GEOMETRY)
    check(f'geometry_at_1280_and_390 {tag}: {state}: nothing scrolls sideways, the bar and the page '
          'are inside the window', r['over'] == [0, 0] and g['bar'] and g['body'], [r['over'], g['bar'], g['body']])
    check(f'geometry_at_1280_and_390 {tag}: {state}: the page behind is where it was',
          g['button'] == before['button'] and g['scroll'] == before['scroll'], [before['button'], g['button']])
    return g


def shot(b, theme, name):
    folder = os.environ.get('WEB_CHECK_SHOTS')
    if folder:
        time.sleep(0.5)
        with open(os.path.join(folder, f'{theme}-tube-{name}.png'), 'wb') as out:
            out.write(b.shot())


def nb(words):
    """The load summary's parts keep their words together (no-break spaces): a wrap falls at a dot."""
    return ' \u00b7 '.join(part.replace(' ', '\u00a0') for part in words.split(' \u00b7 '))


def field_value(b):
    """What the Tube number field shows."""
    return b.page("document.getElementById('popup-sound-tb-number')?.value ?? null")


def type_number(b, text, end='Enter'):
    """`text` in the Tube number field, which a real click focuses, ended by the key `end` (or by the
    focus leaving it, `end='blur'`)."""
    press(b, '#popup-sound-tb-number')
    b.page(f"(() => {{ const f = document.getElementById('popup-sound-tb-number'); f.value = {text!r};"
           " f.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()")
    if end == 'blur':
        b.page("(document.getElementById('popup-sound-tb-number').blur(), 1)")
    else:
        b.press(end)
    time.sleep(0.6)


def type_keys(b, text):
    """`text` typed into the Tube number field with key events (a real click focuses it first)."""
    press(b, '#popup-sound-tb-number')
    b.page("(() => { const f = document.getElementById('popup-sound-tb-number'); f.select(); return 1; })()")
    for ch in text:
        b.press(ch)


def texts(b, ident):
    return b.page(f"document.getElementById({ident!r})?.textContent ?? null")


def case(b, theme):
    tag = f'({theme})'
    b.resize(*DESK)
    time.sleep(0.4)
    b.page(BODY)
    b.page(FAKE)
    time.sleep(0.4)
    b.page("(document.getElementById('fx-button').focus(), 1)")
    behind = b.page(GEOMETRY)
    opened = by_the_menu(b, 'sound')
    pills = b.page(f"{TABS}.map((e) => e.textContent.trim())")
    check(f'the_menu_row_opens_sound_and_the_tab_is_last {tag}: Sound opens on the EQ library tab and the strip '
          'ends with Tube', opened is True and pills[:5] == ['EQ library', 'Loudness', 'Crossfeed', 'Virtual speakers', 'Tube'],
          pills)
    if not tab(b, 'tb', tag):
        close_popup(b, 'sound')
        return
    shown = b.page("[__core.router.state().page, !!document.getElementById('popup-sound-tb-switch'),"
                   " document.querySelectorAll('#popup-sound .fpt-reserve').length,"
                   " document.querySelectorAll('#popup-sound input[type=range]').length,"
                   " [...document.querySelectorAll('#popup-sound details')].map((e) => e.open),"
                   " !!document.querySelector('#popup-sound .fp-pill')]")
    check(f'the_menu_row_opens_sound_and_the_tab_is_last {tag}: a click on Tube shows the tab: its switch, the reserve '
          'said once, thirteen sliders, two closed folds, no pills',
          shown == ['tube', True, 1, 13, [False, False], False], shown)
    words = b.page("document.querySelector('#popup-sound .fpt-reserve').textContent")
    check(f'the_menu_row_opens_sound_and_the_tab_is_last {tag}: the reserve note says the host\'s figure',
          '4.5 dB lower' in words, words)
    g = geometry(b, tag, 'wide, Tube', behind)
    check(f'geometry_at_1280_and_390 {tag}: wide: every slider\'s hit area and every button is at least 44 px',
          min(g['sliders']) >= 44 and min(g['buttons']) >= 44, [g['sliders'], g['buttons']])
    shot(b, theme, 'wide-off')
    # the summary names the headphone, the amp's output and the bloom; the curve is drawn from the
    # host's points
    summary = texts(b, 'popup-sound-tb-bloom-sum')
    curve = b.page("(() => { const d = document.getElementById('popup-sound-tb-curve-line')?.getAttribute('d') ?? '';"
                   " return [(d.match(/[ML]/g) || []).length, !!document.querySelector('#popup-sound-tb-curve svg path.fpx-cross')]; })()")
    check(f'the_load_fold_says_and_draws_the_load {tag}: the summary reads headphone, amp and bloom, and the curve '
          'has the host\'s 61 points with the 0 dB line', summary == nb('300 \u03a9 \u00b7 amp 30 \u03a9 \u00b7 bloom +1.4 dB at 70 Hz')
          and curve == [61, True], [summary, curve])
    # "as measured" is over 0 dB: its centre is where the thumb's centre is at 0 dB, and the track
    # keeps its width while the figure beside it changes width
    place = b.page("""(() => { const s = document.getElementById('popup-sound-tb-knob-amount').getBoundingClientRect();
      const w = [...document.querySelectorAll('#popup-sound .fpt-scale b')].find((e) => e.textContent === 'as measured').getBoundingClientRect();
      const input = document.getElementById('popup-sound-tb-knob-amount');
      const min = Number(input.min), max = Number(input.max);
      const thumb = s.left + 11 + ((0 - min) / (max - min)) * (s.width - 22);
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const widths = [];
      for (const v of ['-20', '30', '0']) { set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true }));
        widths.push(document.getElementById('popup-sound-tb-knob-amount').getBoundingClientRect().width); }
      return { off: (w.left + w.width / 2) - thumb, widths }; })()""")
    check(f'as_measured_is_over_zero_db {tag}: its centre is within 1.5 px of the 0 dB thumb, and the track keeps '
          'its width whatever the figure beside it says', abs(place['off']) <= 1.5 and len(set(place['widths'])) == 1, place)
    # the switch, a voicing from the menu, a roll, the drive switch: one request each, in the
    # stage's words
    press(b, '#popup-sound-tb-switch')
    poll(lambda: len(b.page('window.__tb.posts')) >= 1, 3.0)
    time.sleep(0.5)
    on = b.page("[document.getElementById('popup-sound-tb-switch').getAttribute('aria-checked'),"
                " !document.querySelector('#popup-sound .fpt-off'), !!document.querySelector('#popup-sound-tab-tb .fp-dot, #popup-sound-tab-tb [class*=dot]')]")
    check(f'a_press_is_one_request_in_order {tag}: the switch is one request, `on`, and the page shows it on, with '
          'the dot on the tab', b.page('window.__tb.posts') == [{'kind': 'on'}] and on[:2] == ['true', True], [on, b.page('window.__tb.posts')])
    shot(b, theme, 'wide-on')
    press(b, '#popup-sound-tb-voicing')
    time.sleep(0.3)
    listed = b.page("[...document.querySelectorAll('#popup-sound .fi-opt')].map((e) => e.textContent.trim())")
    picked = b.page("(() => { const o = [...document.querySelectorAll('#popup-sound .fi-opt')]"
                    ".find((e) => e.textContent.trim() === 'SET'); o?.click(); return !!o; })()")
    time.sleep(0.6)
    check(f'a_press_is_one_request_in_order {tag}: the voicing menu lists the four and SET is one request, and the '
          'page shows SET with its own tubes',
          listed == ['OTL', 'Hybrid', 'SET', 'Push-pull'] and picked is True
          and b.page('window.__tb.posts.slice(1)') == [{'kind': 'voicing', 'word': 'set'}]
          and texts(b, 'popup-sound-tb-voicing').strip() == 'SET' and texts(b, 'popup-sound-tb-tube').strip() == SET_FIRST_TUBE,
          [listed, b.page('window.__tb.posts'), texts(b, 'popup-sound-tb-voicing'), texts(b, 'popup-sound-tb-tube')])
    before = field_value(b)
    press(b, '#popup-sound-tb-roll')
    time.sleep(0.6)
    check(f'a_press_is_one_request_in_order {tag}: Roll a new one is one request and the number is the host\'s',
          b.page('window.__tb.posts.slice(-1)') == [{'kind': 'roll'}] and field_value(b) == '2'
          and before == '1', [before, field_value(b)])
    # a number typed with keys and no Enter, then a press on another control: the press lands (its
    # click is not lost to the redraw the leaving of the field causes) and the typed number is sent
    # first
    for what, number, selector, landed in (
            ('Roll', 777, '#popup-sound-tb-roll', "window.__tb.posts.slice(-1)[0]?.kind === 'roll'"),
            ('Reset', 791, '#popup-sound-tb-reset', "window.__tb.posts.slice(-1)[0]?.kind === 'reset'"),
            ('a fold', 805, '#popup-sound-tb-fold-load > summary',
             "document.getElementById('popup-sound-tb-fold-load').open === true")):
        type_keys(b, str(number))
        press(b, selector)
        time.sleep(0.6)
        posts = b.page('window.__tb.posts')
        check(f'the_typed_number_survives_a_press {tag}: {number} typed, then {what} pressed with no Enter: '
              'both happen (a new number each round, so an earlier round cannot meet it)',
              {'kind': 'number', 'n': number} in posts and b.page(landed) is True,
              [posts[-3:], b.page(landed)])
        if what == 'a fold':
            press(b, selector)
            time.sleep(0.3)
    press(b, '#popup-sound-tb-follow')
    time.sleep(0.6)
    check(f'a_press_is_one_request_in_order {tag}: Drive follows volume is one request',
          b.page('window.__tb.posts.slice(-1)') == [{'kind': 'drive_follows_volume', 'on': True}]
          and b.page("document.getElementById('popup-sound-tb-follow').getAttribute('aria-checked')") == 'true',
          b.page('window.__tb.posts.slice(-1)'))
    # a key on a slider is one request with the step
    b.page("(document.getElementById('popup-sound-tb-knob-amount').focus(), 1)")
    n = len(b.page('window.__tb.posts'))
    b.press('ArrowRight')
    time.sleep(0.6)
    posts = b.page('window.__tb.posts')[n:]
    check(f'a_key_on_a_slider_is_one_request {tag}: an arrow key on Amount is one request, +1 dB',
          posts == [{'kind': 'knobs', 'values': {'amount': 1}}] and texts(b, 'popup-sound-tb-value-amount') == '+1 dB',
          [posts, texts(b, 'popup-sound-tb-value-amount')])
    # a real drag: far fewer requests than pointer moves, the last at the value reached
    n = len(b.page('window.__tb.posts'))
    box = b.page("(() => { const r = document.getElementById('popup-sound-tb-knob-amount').getBoundingClientRect();"
                 " return [r.left, r.top + r.height / 2, r.width]; })()")
    b.page("""(() => { const c = window.__drag = { inputs: 0, frames: 0, on: true };
      document.getElementById('popup-sound-tb-knob-amount').addEventListener('input', () => { c.inputs += 1; });
      const loop = () => { if (c.on) { c.frames += 1; requestAnimationFrame(loop); } };
      requestAnimationFrame(loop); return 1; })()""")
    b.drag(box[0] + box[2] * 0.5, box[1], box[0] + box[2] * 0.9, box[1])
    time.sleep(0.8)
    counted = b.page("(window.__drag.on = false, [window.__drag.inputs, window.__drag.frames])")
    posts = b.page('window.__tb.posts')[n:]
    amount = b.page("document.getElementById('popup-sound-tb-knob-amount').value")
    shown_amount = texts(b, 'popup-sound-tb-value-amount')
    check(f'a_drag_is_at_most_one_request_a_frame {tag}: a real drag on Amount ends at the value reached, and the '
          'number beside the slider is it', len(posts) >= 1 and posts[-1] == {'kind': 'knobs', 'values': {'amount': int(amount)}}
          and all(set(p['values']) == {'amount'} for p in posts) and shown_amount == f'+{amount} dB' and int(amount) > 15, [posts, amount, shown_amount])
    check(f'a_drag_is_at_most_one_request_a_frame {tag}: the drag sent no more requests than frames passed (and than its inputs, '
          'plus the one at its end), and the last value sent is the slider\'s final value', len(posts) <= counted[1] and counted[0] >= 1
          and len(posts) <= counted[0] + 1 and posts[-1]['values']['amount'] == int(amount), [len(posts), counted])
    # many input events inside one frame: one request for them, the newest value of each knob
    n = len(b.page('window.__tb.posts'))
    b.page("""(() => { const s = document.getElementById('popup-sound-tb-knob-warmth');
      const fire = (type) => s.dispatchEvent(new Event(type, { bubbles: true }));
      s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (let v = 5; v <= 40; v += 5) { set.call(s, String(v)); fire('input'); }
      return 1; })()""")
    time.sleep(0.6)
    mid = b.page('window.__tb.posts')[n:]
    check(f'a_drag_is_at_most_one_request_a_frame {tag}: eight input events inside one frame are one request, the '
          'newest value', mid == [{'kind': 'knobs', 'values': {'warmth': 40}}], mid)
    b.page("(document.getElementById('popup-sound-tb-knob-warmth').dispatchEvent(new Event('change', { bubbles: true }))"
           ", window.dispatchEvent(new PointerEvent('pointerup')), 1)")
    time.sleep(0.6)
    # the folds keep their state through a redraw, and the summary shows the bloom
    press(b, '#popup-sound-tb-fold-load > summary')
    time.sleep(0.3)
    opened = b.page("document.getElementById('popup-sound-tb-fold-load').open")
    sums = b.page("document.getElementById('popup-sound-tb-bloom-sum').textContent")
    press(b, '#popup-sound-tb-roll')
    time.sleep(0.6)
    check(f'the_folds_keep_their_state {tag}: Headphone load opens, its summary shows the bloom, and it stays open '
          'through a change that redraws the page; the other fold is closed',
          opened is True and nb('bloom +1.4 dB at 70 Hz') in sums and b.page("document.getElementById('popup-sound-tb-fold-load').open") is True
          and b.page("document.getElementById('popup-sound-tb-fold-imperf').open") is False, [opened, sums])
    shot(b, theme, 'wide-load')
    # the colours are the theme's tokens
    colours = b.page("""(() => { const probe = (v) => { const e = document.createElement('i'); e.style.color = `var(${v})`;
        document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      return getComputedStyle(document.querySelector('#popup-sound .fpx-switch-track')).backgroundColor === probe('--frame-accent'); })()""")
    check(f'the_colours_are_the_themes_tokens {tag}: the switch\'s on track is the frame token', colours is True, colours)
    # keyboard: the tabs by the arrows (Tube is the last, so the arrow right wraps), Tab inside,
    # Escape
    b.page("(document.getElementById('popup-sound-tab-tb').focus(), 1)")
    b.press('ArrowLeft')
    time.sleep(0.4)
    back = [page_of(b), b.page('document.activeElement.id')]
    b.press('ArrowRight')
    time.sleep(0.4)
    fwd = [page_of(b), b.page('document.activeElement.id')]
    check(f'the_keyboard_and_escape {tag}: the arrows move between the tabs, Tube after Virtual speakers',
          back == ['speakers', 'popup-sound-tab-sp'] and fwd == ['tube', 'popup-sound-tab-tb'], [back, fwd])
    seen = []
    for _ in range(14):
        b.press('Tab')
        seen.append(b.page("document.activeElement.id || document.activeElement.className"))
    inside = b.page("document.activeElement.closest('.fp') !== null")
    check(f'the_keyboard_and_escape {tag}: Tab goes round the menus, Roll and the sliders and stays in the popup',
          inside is True and 'popup-sound-tb-voicing' in seen and 'popup-sound-tb-roll' in seen
          and 'popup-sound-tb-knob-amount' in seen, seen)
    b.page("(document.getElementById('popup-sound-tb-voicing').focus(), 1)")
    b.press('Enter')
    time.sleep(0.4)
    listed = b.page("!!document.querySelector('#popup-sound .fi-list')")
    b.press('Escape')
    time.sleep(0.4)
    still = b.page("!!document.getElementById('popup-sound') && !document.querySelector('#popup-sound .fi-list')")
    b.press('Escape')
    gone = poll(lambda: b.page('!document.getElementById("popup-sound")'), 3.0)
    focus = b.page('document.activeElement.id')
    check(f'the_keyboard_and_escape {tag}: Escape closes the open menu first, then the popup, the focus back on '
          'the frame\'s button', listed is True and still is True and gone is True and focus == 'fx-button',
          [listed, still, gone, focus])
    # a phone
    b.resize(*PHONE)
    time.sleep(0.5)
    b.page(BODY)
    b.page("(document.getElementById('fx-button').focus(), 1)")
    behind = b.page(GEOMETRY)
    by_the_menu(b, 'sound')
    if not tab(b, 'tb', tag):
        close_popup(b, 'sound')
        b.resize(*DESK)
        return
    g = geometry(b, tag, 'phone, Tube', behind)
    check(f'geometry_at_1280_and_390 {tag}: phone: every slider\'s hit area and every button is at least 44 px',
          min(g['sliders']) >= 44 and min(g['buttons']) >= 44, [g['sliders'], g['buttons']])
    # the three words under Amount are clear of each other (4 px or more) and inside their cell at
    # 390 px
    words = b.page("""(() => { const scale = document.querySelector('#popup-sound .fpt-scale');
      scale.scrollIntoView({ block: 'center' });
      const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; };
      const [start, mid, end] = ['.fpt-start', '.fpt-mid', '.fpt-end'].map((k) => box(scale.querySelector(k)));
      return { start, mid, end, cell: box(scale.querySelector('div')) }; })()""")
    check(f'the_words_under_amount_are_clear_at_390 {tag}: cleaner, as measured and exaggerated are 4 px or more '
          'apart and inside the track\'s cell', words['mid'][0] - words['start'][1] >= 4
          and words['end'][0] - words['mid'][1] >= 4 and words['start'][0] >= words['cell'][0] - 1
          and words['end'][1] <= words['cell'][1] + 1, words)
    press(b, '#popup-sound-tb-fold-imperf > summary')
    time.sleep(0.3)
    g = geometry(b, tag, 'phone, Tube with a fold open', behind)
    shot(b, theme, 'phone-on')
    close_popup(b, 'sound')
    b.resize(*DESK)
    time.sleep(0.4)


def real(b, theme):
    """The same tab over the daemon's own route and view (no overlay): the view has the host's words, a
    key on Amount reaches `api/v1/host/tube` and the number drawn is the host's, Roll changes the tube
    number, a voicing pick reaches the host."""
    tag = f'({theme})'
    b.resize(*DESK)
    time.sleep(0.4)
    b.page(BODY)
    b.page("(document.getElementById('fx-button').focus(), 1)")
    by_the_menu(b, 'sound')
    if not tab(b, 'tb', tag):
        close_popup(b, 'sound')
        return
    view = "__core.model.page().host?.computer?.eq?.tube"
    have = poll(lambda: b.page(f"!!{view}"), 5.0)
    drawn = b.page("[document.getElementById('popup-sound-tb-voicing')?.textContent,"
                   " document.querySelectorAll('#popup-sound input[type=range]').length,"
                   " document.querySelector('#popup-sound .fpt-reserve')?.textContent]")
    check(f'real_daemon {tag}: the host\'s own view is drawn (voicing, thirteen sliders, the reserve)',
          have is True and drawn[0].strip() == 'OTL' and drawn[1] == 13 and 'dB lower' in drawn[2], [have, drawn])
    # a refresh that changes nothing the tab shows (the daemon's volume moves) keeps an open menu
    press(b, '#popup-sound-tb-voicing')
    time.sleep(0.3)
    b.page("(window.__hosts = 0, __core.model.on('host', () => { window.__hosts += 1; }), 1)")
    volume = b.page('__core.model.page().host?.computer?.volume?.pct')
    b.page(f"__core.actions.computer.setVolume({33 if volume != 33 else 34}).then(() => 1)")
    arrived = poll(lambda: b.page('window.__hosts') >= 1, 6.0)
    time.sleep(0.5)
    kept = b.page("[document.querySelectorAll('#popup-sound .fi-opt').length,"
                  " document.getElementById('popup-sound-tb-voicing').getAttribute('aria-expanded')]")
    check(f'a_refresh_keeps_an_open_menu {tag}: the Voicing menu is still open after a host refresh that changes '
          'nothing on the tab', arrived is True and kept == [4, 'true'], [arrived, kept])
    b.press('Escape')
    time.sleep(0.3)
    before = b.page(f"{view}.values.amount")
    b.page("(document.getElementById('popup-sound-tb-knob-amount').focus(), 1)")
    b.press('ArrowRight')
    held = poll(lambda: b.page(f"{view}.values.amount") != before, 6.0)
    time.sleep(0.6)
    now = b.page(f"{view}.values.amount")
    check(f'real_daemon {tag}: a key on Amount reaches the host and the page shows the host\'s number',
          held is True and now == before + 1 and texts(b, 'popup-sound-tb-value-amount') == f'+{now:g} dB',
          [before, now, texts(b, 'popup-sound-tb-value-amount')])
    number = b.page(f"{view}.values.number")
    press(b, '#popup-sound-tb-roll')
    rolled = poll(lambda: b.page(f"{view}.values.number") != number, 6.0)
    time.sleep(0.6)
    check(f'real_daemon {tag}: Roll a new one reaches the host, which gives a new number',
          rolled is True and field_value(b) == str(b.page(f'{view}.values.number')),
          [number, field_value(b)])
    # the number is typed: the host's number changes, a number out of range or not whole is refused
    # with the range, Escape puts the shown number back, a roll redraws the field
    type_number(b, '4242')
    got = poll(lambda: b.page(f"{view}.values.number") == 4242, 6.0)
    check(f'the_tube_number_is_typed {tag}: Enter on 4242 reaches the host, which holds it, and the field shows it',
          got is True and field_value(b) == '4242', [got, field_value(b), b.page(f"{view}.values.number")])
    for bad in ('70000', 'abc'):
        type_number(b, bad)
        said = texts(b, 'popup-sound-tb-words')
        check(f'the_tube_number_is_typed {tag}: {bad} is refused with the range, the host keeps 4242 and the '
              'field goes back to it',
              said == 'The tube number is a whole number from 0 to 65535.' and b.page(f"{view}.values.number") == 4242
              and field_value(b) == '4242', [bad, said, b.page(f"{view}.values.number"), field_value(b)])
    press(b, '#popup-sound-tb-number')
    b.page("(() => { const f = document.getElementById('popup-sound-tb-number'); f.value = '555';"
           " f.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()")
    b.press('Escape')
    time.sleep(0.4)
    check(f'the_tube_number_is_typed {tag}: Escape puts the shown number back and the popup stays open',
          field_value(b) == '4242' and page_of(b) == 'tube', [field_value(b), page_of(b)])
    type_number(b, '9', 'blur')
    left = poll(lambda: b.page(f"{view}.values.number") == 9, 6.0)
    check(f'the_tube_number_is_typed {tag}: leaving the field sets the number', left is True, [left, field_value(b)])
    press(b, '#popup-sound-tb-roll')
    after = poll(lambda: b.page(f"{view}.values.number") != 9, 6.0)
    time.sleep(0.6)
    check(f'the_tube_number_is_typed {tag}: a roll after a typed number gives the host\'s new number in the field',
          after is True and field_value(b) == str(b.page(f"{view}.values.number")), [after, field_value(b)])
    # the load's curve is the host's and changes with the headphone
    press(b, '#popup-sound-tb-fold-load > summary')
    time.sleep(0.3)
    line = "document.getElementById('popup-sound-tb-curve-line')?.getAttribute('d') ?? ''"
    first = b.page(line)
    summary_before = texts(b, 'popup-sound-tb-bloom-sum')
    press(b, '#popup-sound-tb-load-preset')
    time.sleep(0.3)
    chose = b.page("(() => { const o = [...document.querySelectorAll('#popup-sound .fi-opt')]"
                   ".find((e) => e.textContent.trim() === 'Planar'); o?.click(); return !!o; })()")
    changed = poll(lambda: b.page(line) not in ('', first), 6.0)
    time.sleep(0.6)
    check(f'the_load_curve_follows_the_headphone {tag}: the curve is drawn from the host\'s points and picking '
          'the Planar load changes it and the summary', first.count('L') == 60 and chose is True and changed is True
          and texts(b, 'popup-sound-tb-bloom-sum') != summary_before, [first[:40], chose, changed, summary_before, texts(b, 'popup-sound-tb-bloom-sum')])
    press(b, '#popup-sound-tb-voicing')
    time.sleep(0.3)
    picked = b.page("(() => { const o = [...document.querySelectorAll('#popup-sound .fi-opt')]"
                    ".find((e) => e.textContent.trim() === 'Hybrid'); o?.click(); return !!o; })()")
    time.sleep(1.0)
    got = b.page(f"[{view}.voicing, document.getElementById('popup-sound-tb-voicing').textContent.trim()]")
    check(f'real_daemon {tag}: picking Hybrid reaches the host, which says so', picked is True and got == ['hybrid', 'Hybrid'], got)
    # the Preset menu: Hybrid at its stock values is Stock, a roll keeps it, a moved knob is Custom
    word = lambda: texts(b, 'popup-sound-tb-preset').strip()
    stock = word()
    press(b, '#popup-sound-tb-roll')
    time.sleep(1.0)
    rolled = word()
    b.page("(document.getElementById('popup-sound-tb-knob-amount').focus(), 1)")
    b.press('ArrowRight')
    time.sleep(1.0)
    moved = word()
    check(f'the_preset_menu_reads_stock_and_custom {tag}: Hybrid at its stock values reads Stock, a roll keeps it, '
          'a moved knob reads Custom', [stock, rolled, moved] == ['Stock', 'Stock', 'Custom'], [stock, rolled, moved])
    close_popup(b, 'sound')


STAGE = ("[...document.querySelectorAll('[data-stage=\"tube\"]')].filter((e) => !e.closest('.fp-box')"
         " && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden')")


def strips(b, theme):
    """The Tube stop of the theme's strip with the tube loaded: it shows the stage's level and its word opens
    the Sound popup on the Tube tab; on a phone it is a 44 px target and nothing scrolls sideways."""
    tag = f'({theme})'
    if theme not in ('signal', 'ember', 'paper', 'nightdrive'):
        return
    b.resize(*DESK)
    time.sleep(0.4)
    b.page(BODY)
    # the strip is on the computer's side, with the EQ on
    b.page("(__core.computer.flip('computer'), __core.actions.computer.setMode('eq').then(() => 1), 1)")
    poll(lambda: b.page('__core.model.page().host?.computer?.eq?.on') is True, 6.0)
    b.page("__core.actions.computer.setTube({ kind: 'on' }).then(() => 1)")
    levels = '__core.model.page().host?.computer?.eq?.levels'
    held = poll(lambda: b.page(f'{levels}?.tube_db < 0'), 8.0)
    want = b.page("__core.computer.levelsOf(__core.model.page())?.stages.find((s) => s.key === 'tube')?.text")
    drawn = poll(lambda: b.page(f'{STAGE}.length') == 1, 6.0)
    text = b.page(f"{STAGE}[0]?.textContent ?? ''")
    check(f'the_strip_draws_the_tube_stop {tag}: with the tube loaded the strip has one Tube stop that shows its level',
          held is True and bool(want) and drawn is True and want in text, [held, want, drawn, text])
    if drawn is not True:
        return
    at = b.page(f"""(() => {{ const e = {STAGE}[0]; e.scrollIntoView({{ block: 'center' }});
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return [x, y, document.elementFromPoint(x, y) === e || e.contains(document.elementFromPoint(x, y))]; }})()""")
    b.click(at[0], at[1])
    state = poll(lambda: b.page('__core.router.state().popup') == 'sound' and b.page('__core.router.state().page'), 4.0)
    check(f'the_strip_draws_the_tube_stop {tag}: a click on its word opens the Sound popup on the Tube tab',
          at[2] is True and state == 'tube', [at, state])
    b.page('__core.router.close()')
    poll(lambda: b.page('__core.router.state().popup') is None)
    b.resize(*PHONE)
    time.sleep(0.5)
    b.page(BODY)
    box = b.page(f"(() => {{ const r = {STAGE}[0]?.getBoundingClientRect(); return r ? [r.width, r.height] : null; }})()")
    over = b.page('document.documentElement.scrollWidth - document.documentElement.clientWidth')
    # Night drive's line is click-through under a finger (the popup is the menu's row there): no
    # target to size
    target = theme == 'nightdrive' or (box is not None and box[1] >= 44 and box[0] >= 44)
    check(f'the_strip_draws_the_tube_stop {tag}: on a phone the stop is a 44 px target (Night drive\'s line is '
          'click-through under a finger) and the page does not scroll sideways', box is not None and target and over <= 0,
          [box, over])
    b.resize(*DESK)
    b.page("(__core.computer.flip('dac'), 1)")
    time.sleep(0.4)


def no_way_in(b, theme):
    tag = f'a_guest_has_no_row_and_no_popup ({theme})'
    b.page('(__core.frame.openMenu(), 1)')
    time.sleep(0.3)
    rows = b.page("[...document.querySelectorAll('#fx-menu [id^=\"menu-popup-\"]')].map((e) => e.id)")
    b.page('(__core.frame.closeMenu(), 1)')
    b.page("(__core.router.open('sound', 'tube'), 1)")
    time.sleep(0.5)
    check(f'{tag}: no Sound row, and an open by the router draws nothing',
          rows == ['menu-popup-devices', 'menu-popup-setup', 'menu-popup-help']
          and b.page("!document.getElementById('popup-sound')") is True, rows)


def main():
    """Every case, in every theme; exits 1 on a failure."""
    d = common.Daemon(host='fake')
    try:
        for theme in THEMES:
            b = (common.Chromium if browser == 'chromium' else common.Firefox)(size=DESK)
            try:
                b.preload(modal.HOOK)
                load(b, d, theme)
                case(b, theme)
            finally:
                b.close()
            # the daemon's own state is kept between runs: each theme has a daemon of its own
            fresh = common.Daemon(host='fake')
            b = (common.Chromium if browser == 'chromium' else common.Firefox)(size=DESK)
            try:
                b.preload(modal.HOOK)
                load(b, fresh, theme)
                real(b, theme)
                strips(b, theme)
            finally:
                b.close()
                fresh.stop()
    finally:
        d.stop()
    guest = common.Daemon(host='fake', web='guest = "read"')
    try:
        for theme in THEMES:
            b = (common.Chromium if browser == 'chromium' else common.Firefox)(size=DESK)
            try:
                b.preload(modal.HOOK)
                load(b, guest, theme)
                b.page(BODY)
                no_way_in(b, theme)
            finally:
                b.close()
    finally:
        guest.stop()
    print(f'tube_popup.py: {modal.passed} passed, {len(modal.fails)} failed')
    sys.exit(1 if modal.fails else 0)


if __name__ == '__main__':
    main()
