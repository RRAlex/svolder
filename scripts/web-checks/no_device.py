# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The computer side and the Void Garden work with no Schiit device in reach, in every theme, on a fake host
(`SVOLDER_HOST=fake`: no PipeWire, no sound). Two daemons: `absent` names a device (`Absent`) that
nobody advertises, `none` names none at all.
  the_computer_side_is_not_blocked   on the computer side: the page holds no card, the body is not
                                    dimmed or lost, nothing away or inert is on the page and the theme's own
                                    mood (Night drive's, Void Garden's) is not out of reach or waiting;
                                    a volume write to the computer lands (the host's model reads it back)
  opens_on_the_computer_when_the_device_is_absent   `absent`, no side kept: the page opens on the
                                    computer's side with nothing written to storage; a kept side wins
  none_opens_on_the_computer         `none`: the page opens on the computer side with no flip, and the
                                    switch's other side is `No device`
  the_device_side_says_its_state     the side of the device holds the daemon's card (`Looking for Absent…`;
                                    `No devices` for `none`) and a flip back is the computer again
  void_garden_mounts                 Void Garden has its page and a canvas, and its mood is `ok` on
                                    the computer side
Usage: python3 no_device.py chromium|firefox"""
import json
import os
import sys
import time

import common

browser = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
fails = []
passed = 0
t0 = time.time()
THEMES = ('ember', 'paper', 'signal', 'nightdrive', 'voidgarden')
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
PAGE = '__core.model.page()'
# what dims or blocks a page: a card, the body's lost class, a device laid away, a theme's mood that is not ok
BLOCKS = """(() => { const p = __core.model.page();
  const moods = [...document.querySelectorAll('[data-mood]')].map((e) => e.dataset.mood).filter((m) => m !== 'ok');
  return { card: (p.card && p.card.title) || (p.device && p.device.card && p.device.card.title) || null,
           lost: document.body.classList.contains('lost'),
           away: document.querySelectorAll('.view.away').length,
           inert: document.querySelectorAll('[inert]').length, moods }; })()"""


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


def make():
    return (common.Chromium if browser == 'chromium' else common.Firefox)(size=(1280, 900))


def poll(read, secs=6.0):
    got = read()
    end = time.time() + secs
    while not got and time.time() < end:
        time.sleep(0.1)
        got = read()
    return got


def load(b, d, theme):
    b.goto(f'{d.url}?theme={theme}&effects=off', settle=1.0)
    b.page(BOOT)
    poll(lambda: b.page(f'!!({PAGE}.host?.computer?.volume)'))
    time.sleep(0.5)


def flip(b, side):
    b.page(f"__core.computer.flip('{side}')")
    poll(lambda: b.page('__core.computer.side()') == side)
    time.sleep(0.4)


def case(label, kw, card_title, theme, b, d):
    tag = f'{label}/{theme}'
    load(b, d, theme)
    if label == 'none':
        check(f'none_opens_on_the_computer: {tag}', b.page('__core.computer.side()') == 'computer'
              and b.page(f'__core.computer.switchOf({PAGE})?.dac') == 'No device',
              b.page(f'JSON.stringify(__core.computer.switchOf({PAGE}))'))
    else:
        flip(b, 'computer')
    got = b.page(BLOCKS)
    check(f'the_computer_side_is_not_blocked: {tag}: nothing blocks', got == {
        'card': None, 'lost': False, 'away': 0, 'inert': 0, 'moods': []}, got)
    b.page('__core.actions.computer.setVolume(37).then(() => 1)')
    check(f'the_computer_side_is_not_blocked: {tag}: a volume write lands',
          poll(lambda: b.page(f'{PAGE}.host?.computer?.volume?.pct') == 37), b.page(f'{PAGE}.host?.computer?.volume'))
    b.page('__core.actions.computer.setVolume(100).then(() => 1)')
    if theme == 'voidgarden':
        got = b.page("({ page: !!document.getElementById('voidgarden'), canvas: document.querySelectorAll('canvas').length > 0,"
                     " mood: document.getElementById('voidgarden')?.dataset.mood })")
        check(f'void_garden_mounts: {tag}', got == {'page': True, 'canvas': True, 'mood': 'ok'}, got)
    flip(b, 'dac')
    held = b.page(f"({PAGE}.device?.card ?? {PAGE}.card)?.title ?? null")
    check(f'the_device_side_says_its_state: {tag}', held == card_title, held)
    flip(b, 'computer')
    check(f'the_device_side_says_its_state: {tag}: a flip back is the computer again',
          b.page(f'JSON.stringify({BLOCKS}.card)') == 'null')


CASES = (('absent', dict(blank=True, more=[('Absent', 'aaaaaaaaaaaaaaaa')]), 'Looking for Absent…'),
         ('none', dict(blank=True), 'No devices'))
for label, kw, title in CASES:
    d = common.Daemon(host='fake', **kw)
    b = make()
    try:
        for theme in THEMES:
            case(label, kw, title, theme, b, d)
        found = b.errors if browser == 'chromium' else b.collect_errors()
        check(f'{label}: no page error', found == [], found[:3])
    finally:
        b.close()
        d.stop()


def opens_on_the_computer(theme):
    """An absent device and no side kept: the page opens on the computer's side, writes nothing to the
    browser's storage; a kept side wins."""
    d = common.Daemon(host='fake', blank=True, more=[('Absent', 'aaaaaaaaaaaaaaaa')])
    b = make()
    try:
        load(b, d, theme)
        got = b.page("({ side: __core.computer.side(), kept: localStorage.getItem('svolder.side') })")
        check(f'opens_on_the_computer_when_the_device_is_absent: {theme}',
              got == {'side': 'computer', 'kept': None}, got)
        b.page("localStorage.setItem('svolder.side', 'dac')")
        load(b, d, theme)
        check(f'opens_on_the_computer_when_the_device_is_absent: {theme}: a kept side wins',
              b.page('__core.computer.side()') == 'dac')
    finally:
        b.close()
        d.stop()


for theme in THEMES:
    opens_on_the_computer(theme)
print(f'no_device.py {browser}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
