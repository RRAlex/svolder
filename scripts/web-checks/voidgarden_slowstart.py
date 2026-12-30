# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's slow-start option in a browser (the menu row, its pref and its pace). The pace's table and
the conductor's cadence are the node harness voidgarden-slowstart.mjs's; this one proves the page's side. Cells: `none`
(the row and its pref need no scene) and `webgl2` (the live scene, Full motion: the VJ's pace and the stills).
  the_row_is_in_the_menu_off_by_default    one check row `Slow start` right after Motion's levels and before the Audio panel heading,
                                           no `Night` heading, unchecked, nothing stored by looking
  on_survives_a_reload                     the row flipped on is checked after a reload and storage holds `true`; flipped again it is off
  the_pace_follows_the_option_and_words    (webgl2) off: the VJ's pace is 1; on: the start's 0.55; `slowstart:full` 1,
                                           `slowstart:warm` 0.55, `slowstart:off` 1; a pinning word turns the option on by itself
  a_still_is_equal_on_and_off              (webgl2) the 160 x 90 readback of the still of a seed is the same with the option off, on, and under
                                           `slowstart:warm` and `slowstart:full`: nothing of the pace reaches `frame(seed, t)`
Usage: python3 voidgarden_slowstart.py chromium|firefox [none,webgl2]"""
import sys
import time

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, make, poll

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'none,webgl2').split(',')
ROW = '[data-switch=slow-start]'
CHECKED = f"document.querySelector('{ROW}').getAttribute('aria-checked')"
GRAB = """(async () => { const d = __core.theme.driver; d.freeze(); d.hold(0, 60); await d.still(7, 20);
  const c = document.querySelector('#vg-scene'); const o = document.createElement('canvas'); o.width = 160; o.height = 90;
  const g = o.getContext('2d'); g.drawImage(c, 0, 0, 160, 90); const px = g.getImageData(0, 0, 160, 90).data;
  let h = 2166136261; for (let i = 0; i < px.length; i++) { h = Math.imul(h ^ px[i], 16777619) >>> 0; }
  return h; })()"""


def tag(cell, name):
    return f'{name} ({cell})'


def fresh(cell, d, **kw):
    b = make(cell, **kw)
    vb.forget(b, d)
    return b


def flip(b):
    vb.open_menu(b)
    b.page(f"document.querySelector('{ROW}').scrollIntoView({{ block: 'center' }})")
    vb.click_el(b, ROW)
    time.sleep(0.3)
    if b.page("!!document.querySelector('[data-motion]')"):
        vb.close_menu(b)


def the_row_is_in_the_menu_off_by_default(cell, d):
    b = fresh(cell, d)
    try:
        load(b, d)
        check(tag(cell, 'the_row_is_in_the_menu_off_by_default: the menu opens'), vb.open_menu(b))
        heads = b.page("[...document.querySelectorAll('.fxh')].map((e) => e.textContent.trim())")
        check('  the headings are Motion, Audio panel, Detail, Renderer (no Night)',
              heads == ['Motion', 'Audio panel', 'Detail', 'Renderer'], heads)
        rows = b.page("[...document.querySelectorAll('[data-switch]')].map((e) => e.dataset.switch + '=' + e.textContent.trim())")
        check('  the switches: Slow start, then Pin features panel', rows == ['slow-start=Slow start', 'panel-pin=Pin features panel'], rows)
        check('  Slow start is off by default', b.page(CHECKED) == 'false', b.page(CHECKED))
        order = b.page("(() => { const all = [...document.querySelectorAll('[data-motion],[data-panel],[data-switch]')];"
                       " return all.map((e) => e.dataset.motion ? 'motion' : e.dataset.panel ? 'panel' : e.dataset.switch).join(' '); })()")
        check('  and sits after the Motion levels, before the Audio panel rows',
              order.startswith('motion motion motion slow-start panel'), order)
        check('  no storage written by looking', vb.pref(b, 'slow-start') is None, vb.pref(b, 'slow-start'))
    finally:
        b.close()


def on_survives_a_reload(cell, d):
    b = fresh(cell, d)
    try:
        load(b, d)
        flip(b)
        check(tag(cell, 'on_survives_a_reload: the row is on and storage holds true'), vb.pref(b, 'slow-start') is True, vb.pref(b, 'slow-start'))
        load(b, d)
        vb.open_menu(b)
        check('  after a reload it is checked', b.page(CHECKED) == 'true', b.page(CHECKED))
        vb.close_menu(b)
        flip(b)
        vb.open_menu(b)
        check('  flipped again it is off', b.page(CHECKED) == 'false' and vb.pref(b, 'slow-start') is False, [b.page(CHECKED), vb.pref(b, 'slow-start')])
        check('  no console error or warning', vb.logs(b) == [], vb.logs(b)[:3])
    finally:
        b.close()


def pace(b, d, query, on):
    """The VJ's pace in a fresh live page at `query` with the option `on`, once it has stepped."""
    load(b, d, query)
    b.page(f"(() => {{ localStorage.setItem('svolder.theme.voidgarden.slow-start', '{'true' if on else 'false'}'); return 1; }})()")
    load(b, d, query)
    poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)
    time.sleep(1.5)
    return b.page(f'{DRIVER}.slowStart()')


def the_pace_follows_the_option_and_words(cell, d):
    b = fresh(cell, d)
    try:
        base = '?theme=voidgarden'
        got = {
            'off': pace(b, d, base, False),
            'on': pace(b, d, base, True),
            'full': pace(b, d, base + '&vg-debug=slowstart:full', True),
            'warm': pace(b, d, base + '&vg-debug=slowstart:warm', True),
            'wordoff': pace(b, d, base + '&vg-debug=slowstart:off', True),
            'wordnoopt': pace(b, d, base + '&vg-debug=slowstart:warm', False),
        }
        near = lambda a, v: a is not None and abs(a - v) < 0.01
        check(tag(cell, 'the_pace_follows_the_option_and_words: off is 1'), near(got['off'], 1), got)
        check('  on starts the start at 0.55', near(got['on'], 0.55), got)
        check('  slowstart:full is 1, :warm is 0.55', near(got['full'], 1) and near(got['warm'], 0.55), got)
        check('  slowstart:off forces 1 with the option on, and a pinning word asks for the option itself (0.55 with it off)',
              near(got['wordoff'], 1) and near(got['wordnoopt'], 0.55), got)
    finally:
        vb.forget(b, d)
        b.close()


def a_still_is_equal_on_and_off(cell, d):
    b = fresh(cell, d)
    try:
        base = '?theme=voidgarden'
        hashes = {}
        for name, query, on in [('off', base, False), ('on', base, True), ('warm', base + '&vg-debug=slowstart:warm', True),
                                ('full', base + '&vg-debug=slowstart:full', True)]:
            load(b, d, query)
            b.page(f"(() => {{ localStorage.setItem('svolder.theme.voidgarden.slow-start', '{'true' if on else 'false'}'); return 1; }})()")
            load(b, d, query)
            poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
            hashes[name] = b.page(GRAB)
        check(tag(cell, 'a_still_is_equal_on_and_off: the still of seed 7 at 20 s is the same four ways'),
              len(set(hashes.values())) == 1 and hashes['off'], hashes)
        check('  no console error or warning', vb.logs(b) == [], vb.logs(b)[:3])
    finally:
        vb.forget(b, d)
        b.close()


for cell in CELLS:
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        if cell == 'none':
            the_row_is_in_the_menu_off_by_default(cell, d)
            on_survives_a_reload(cell, d)
        else:
            the_pace_follows_the_option_and_words(cell, d)
            a_still_is_equal_on_and_off(cell, d)
    finally:
        d.stop()
vb.done('voidgarden_slowstart.py')
