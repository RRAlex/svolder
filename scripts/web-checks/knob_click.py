# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""A click on the volume knob's ring jumps there: the reading goes to the step the click's angle
stands for; a click above three quarters climbs; a click while a climb shows only stops it; a
cap held in [web] max_volume_db holds a click too; a press that moves 10 px is a drag; a click in
the centre, on the readout, in the SVG's corners and in the gap at the bottom writes nothing, and
one on the step already held leaves the volume there; holding + or - repeats the step and a release ends it; a turn of
the wheel that scrolls the page until the dial lies under the pointer leaves the volume alone, as does one during which
the dial comes there by itself or another one takes its place, and turned back at once it is quieter; a tap under
Chromium's touch emulation jumps like a click. Numbers from the page, no pictures.
Usage: python3 knob_click.py chromium|firefox"""
import math
import sys

import common
from tally import BOOT, check, done

browser = sys.argv[1] if len(sys.argv) > 1 else 'chromium'


HOOK = """(() => { window.__posts = []; const f = window.fetch;
  window.fetch = (...a) => { window.__posts.push(String(a[0])); return f(...a); }; })()"""
STATE = """(() => { const k = document.querySelector('sv-knob'); const g = k.geometry();
  return { raw: k.raw, lo: k.lo, hi: k.hi, cap: k.cap, climbing: k.climbing(),
           cx: g.cx, cy: g.cy, r: g.radius,
           num: k.querySelector('.big .num').textContent,
           live: k.texts[k.raw - k.lo] ?? '', goal: k.texts[(k.target ?? -1) - k.lo] ?? '',
           posts: window.__posts.filter((p) => /volume/.test(p)).length }; })()"""


def state(b):
    return b.ev(STATE)


def angle_of(s, step):
    return -135 + 270 * (step - s['lo']) / (s['hi'] - s['lo'])


def pt(s, deg, k=0.9):
    a = math.radians(deg)
    return s['cx'] + k * s['r'] * math.sin(a), s['cy'] - k * s['r'] * math.cos(a)


def at_frac(s, frac):
    """The step a fraction of the range up, and the point on the ring that stands for it."""
    step = s['lo'] + round(frac * (s['hi'] - s['lo']))
    return step, pt(s, angle_of(s, step))


def press_move_release(b, x, y, dx, dy):
    """A press at (x, y), a move by (dx, dy) in steps of 2 px with the button down, a release."""
    n = max(1, int(math.hypot(dx, dy) // 2))
    if browser == 'chromium':
        base = {'button': 'left', 'clickCount': 1}
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y})
        b.send('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': x, 'y': y, **base,
                                            'buttons': 1})
        for i in range(1, n + 1):
            b.send('Input.dispatchMouseEvent', {
                'type': 'mouseMoved', 'x': x + dx * i / n, 'y': y + dy * i / n,
                'button': 'left', 'buttons': 1})
        b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': x + dx, 'y': y + dy,
                                            **base})
    else:
        acts = [{'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x),
                 'y': int(y)}, {'type': 'pointerDown', 'button': 0}]
        for i in range(1, n + 1):
            acts.append({'type': 'pointerMove', 'duration': 0, 'origin': 'viewport',
                         'x': int(x + dx * i / n), 'y': int(y + dy * i / n)})
        acts.append({'type': 'pointerUp', 'button': 0})
        b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse',
                                          'parameters': {'pointerType': 'mouse'},
                                          'actions': acts}]})
    b.sleep(0.2)


STEP_AT = """((sign) => { const r = document.querySelector('sv-knob .step[data-step="' + sign + '"]').getBoundingClientRect();
  return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; })"""


def hold_at(b, x, y, secs):
    """A press at (x, y), held `secs` with the pointer still, a release."""
    if browser == 'chromium':
        base = {'button': 'left', 'clickCount': 1}
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y})
        b.send('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': x, 'y': y, **base, 'buttons': 1})
        b.sleep(secs)
        b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': x, 'y': y, **base})
    else:
        b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'},
                                          'actions': [{'type': 'pointerMove', 'duration': 0, 'origin': 'viewport',
                                                       'x': int(x), 'y': int(y)},
                                                      {'type': 'pointerDown', 'button': 0},
                                                      {'type': 'pause', 'duration': int(secs * 1000)},
                                                      {'type': 'pointerUp', 'button': 0}]}]})
    b.sleep(0.3)


def notches(b, x, y, dy, n):
    """`n` notches of the wheel in one turn, one every 60 ms, with the pointer at (x, y)."""
    if browser == 'chromium':
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y})
        for _ in range(n):
            b.send('Input.dispatchMouseEvent', {'type': 'mouseWheel', 'x': x, 'y': y, 'deltaX': 0, 'deltaY': dy})
            b.sleep(0.06)
    else:
        b._post('/actions', {'actions': [{'type': 'wheel', 'id': 'wheel', 'actions': [
            {'type': 'scroll', 'origin': 'viewport', 'x': int(x), 'y': int(y), 'deltaX': 0, 'deltaY': dy, 'duration': 0},
            {'type': 'pause', 'duration': 60}] * n}]})


def make(daemon, size=(1280, 1100), **kw):
    b = (common.Chromium if browser == 'chromium' else common.Firefox)(size=size, **kw)
    b.goto(daemon.url + '?effects=off', settle=1.0)
    b.ev(HOOK)
    b.sleep(0.5)
    return b


dac = common.Daemon('gungnir2-v2')
b = make(dac)
try:
    s = state(b)
    check('the dial is live with a range', s['raw'] is not None and s['hi'] > s['lo'], s)
    quarter = s['lo'] + 0.75 * (s['hi'] - s['lo'])

    # a click below three quarters sets that step
    step, (x, y) = at_frac(s, 0.40)
    b.click(x, y)
    b.sleep(1.0)
    got = state(b)
    check('a click at 40 % of the sweep sets that step', got['raw'] == step and not got['climbing'],
          [step, got])
    step2, (x, y) = at_frac(s, 0.20)
    b.click(x, y)
    b.sleep(1.0)
    got = state(b)
    check('  a click lower down sets that one', got['raw'] == step2, [step2, got])

    # a click on the step held is told to the daemon, for the page may not know what another hand did
    before = state(b)
    _, (x, y) = at_frac(s, 0.20)
    b.click(x, y)
    b.sleep(0.5)
    after = state(b)
    check('a click on the step already held leaves the volume there',
          after['posts'] == before['posts'] + 1 and after['raw'] == before['raw'] and not after['climbing'],
          [before, after])

    # a click above three quarters climbs; a click during it stops it and does not jump
    top, (x, y) = at_frac(s, 0.97)
    b.click(x, y)
    b.sleep(0.8)
    a = state(b)
    check('a click at 97 % starts a climb (three quarters written, the knob shows the climb)',
          a['climbing'] and a['raw'] >= quarter - 1 and a['raw'] < top, [top, a])
    # the big number follows the live level while the climb runs, not the step it climbs to
    check('  the big number counts the live level, not the climb\'s target',
          a['num'] == a['live'].split(' ')[0] and a['num'] != a['goal'].split(' ')[0], a)
    b.sleep(0.5)
    a2 = state(b)
    check('  the reading rises over time', a2['raw'] > a['raw'], [a, a2])
    low, (x, y) = at_frac(s, 0.30)
    b.click(x, y)
    b.sleep(0.8)
    c = state(b)
    check('a click during the climb stops it and does not jump',
          not c['climbing'] and c['raw'] >= a2['raw'] and c['raw'] != low, [a2, c])
    b.sleep(1.0)
    c2 = state(b)
    check('  the reading no longer rises', c2['raw'] == c['raw'], [c, c2])
    b.click(x, y)
    b.sleep(1.0)
    c3 = state(b)
    check('  the next click jumps', c3['raw'] == low, [low, c3])

    # a press moved 10 px round the ring is a drag, not a jump to the press point
    start = state(b)
    far, _ = at_frac(s, 0.70)
    deg = angle_of(s, far)
    x, y = pt(s, deg)
    a_rad = math.radians(deg)
    press_move_release(b, x, y, 10 * math.cos(a_rad), 10 * math.sin(a_rad))
    b.sleep(1.0)
    d = state(b)
    check('a press moved 10 px round the ring is a drag from where the volume was',
          d['raw'] != far and start['raw'] < d['raw'] <= start['raw'] + 6, [start, far, d])

    # the centre and the gap write nothing
    before = state(b)
    b.click(s['cx'], s['cy'])
    b.sleep(0.5)
    mid = state(b)
    check('a click in the centre writes nothing', mid['posts'] == before['posts']
          and mid['raw'] == before['raw'], [before, mid])
    # the readout and the empty corners of the dial's box write nothing
    spots = b.ev("""(() => { const k = document.querySelector('sv-knob');
      const mid = (sel) => { const r = document.createRange();
        r.selectNodeContents(k.querySelector(sel)); const b = r.getBoundingClientRect();
        return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; };
      const v = k.querySelector('svg').getBoundingClientRect();
      const n = document.createRange(); n.selectNodeContents(k.querySelector('.big .num'));
      const nb = n.getBoundingClientRect(), ny = (nb.top + nb.bottom) / 2;
      return { unit: mid('.big .unit'), numR: [nb.right - 2, ny], numL: [nb.left + 2, ny],
               corner: [v.left + 4, v.top + 4], corner2: [v.right - 4, v.bottom - 4] }; })()""")
    for name, label in (('unit', "the readout's unit"), ('numR', "the readout's last digit"),
                        ('numL', "the readout's first character"),
                        ('corner', "the SVG's top corner"),
                        ('corner2', "the SVG's bottom corner")):
        before = state(b)
        b.click(*spots[name])
        b.sleep(0.5)
        got = state(b)
        check(f'a click on {label} writes nothing',
              got['posts'] == before['posts'] and got['raw'] == before['raw'],
              [name, spots[name], before, got])
    for deg in (180, 150, -150):
        x, y = pt(s, deg)
        b.click(x, y)
        b.sleep(0.5)
        gap = state(b)
        check(f'a click in the gap ({deg} deg) writes nothing',
              gap['posts'] == before['posts'] and gap['raw'] == before['raw'], [before, gap])
    # the + and - buttons: a press steps once, held it repeats (after about 380 ms, then every 70 ms), a release ends it
    before = state(b)
    hold_at(b, *b.ev(f'({STEP_AT})(1)'), 1.3)
    b.sleep(0.7)
    up = state(b)
    b.sleep(1.0)
    rest = state(b)
    check('holding + repeats the step and the release ends it',
          up['raw'] >= before['raw'] + 5 and rest['raw'] == up['raw'], [before, up, rest])
    hold_at(b, *b.ev(f'({STEP_AT})(-1)'), 1.3)
    b.sleep(0.7)
    down = state(b)
    check('  holding - steps it down the same way', down['raw'] <= up['raw'] - 5, [up, down])
    check('no page error', (b.errors if browser == 'chromium' else b.collect_errors()) == [])
finally:
    b.close()
    dac.stop()

# The wheel and the dial: a turn that scrolls the page goes on scrolling it where the dial comes under the pointer, and at
# the page's end, where nothing scrolls any more, it still does not turn the dial; nor does one during which the dial comes
# there by itself, or another one takes its place. Quieter is heard at once, and the next turn is the dial's.
NOTED = """(() => { window.__notches = []; window.addEventListener('wheel', (e) => window.__notches.push(e.timeStamp),
  { capture: true, passive: true }); return 1; })()"""
LONGEST = 'Math.max(0, ...window.__notches.map((t, i, all) => (i ? t - all[i - 1] : 0)))'


def turn(b, begin, *parts):
    """One turn of the wheel in `parts`, after `begin` and a rest: the dial before and after it. Done again while a busy
    machine leaves half a second between two of its notches, which makes two turns of it."""
    for _ in range(5):
        begin()
        b.sleep(1.0)
        before = state(b)
        b.ev('(window.__notches.length = 0, 1)')
        for part in parts:
            part()
        longest = b.ev(LONGEST)
        b.sleep(0.8)
        if longest < 450:
            break
    return before, state(b)


far = common.Daemon('gungnir2-v2')
b = make(far, size=(1280, 720))
try:
    b.ev(NOTED)
    s = state(b)
    x, y = s['cx'], s['cy']
    down = round(s['r'] + 150)

    def scroll(to):
        return lambda: b.ev(f'(window.scrollTo(0, {to}), 1)')

    def wheel(dy, n, at=None):
        return lambda: notches(b, *(at or (x, y)), dy, n)

    def under():
        return b.ev(f"!!document.elementFromPoint({x}, {y})?.closest('sv-knob')")

    was, now = turn(b, scroll(down), wheel(-100, 14))
    check('a turn of the wheel that scrolls the page up to the dial leaves the volume alone',
          b.ev('window.scrollY') == 0 and under() and now['raw'] == was['raw'] and now['posts'] == was['posts'], [was, now])
    was, now = turn(b, scroll(0), wheel(-100, 1))
    check('  the next turn, begun on the dial, is a step a notch', now['raw'] == was['raw'] + 1, [was, now])
    was, now = turn(b, scroll(down), wheel(-100, 14), wheel(100, 3))
    check('  scrolled up to the dial and turned back at once, it is quieter by a step a notch',
          now['raw'] == was['raw'] - 3, [was, now])
    was, now = turn(b, scroll(0), wheel(60, 2, at=(10, y)), lambda: notches(b, x, state(b)['cy'], 100, 3))
    check('  scrolled down beside the dial, and the pointer moved onto it at once, it is quieter by a step a notch',
          now['raw'] == was['raw'] - 3, [was, now])

    def above(high):
        return lambda: b.ev(f"(document.querySelector('.app').style.paddingTop = '{high}', window.scrollTo(0, 0), 1)")

    there = []
    was, now = turn(b, above('400px'), wheel(-100, 3), lambda: there.append(under()), above(''), wheel(-100, 4))
    check('a turn of the wheel during which the dial comes under the pointer by itself makes it no louder',
          not any(there) and under() and now['raw'] == was['raw'], [there, was, now])
finally:
    b.close()
    far.stop()

both = common.Daemon('gungnir2-v2', host='fake')
b = make(both, size=(1280, 720))
try:
    b.ev(NOTED)
    b.page(BOOT)
    b.ev("(document.querySelector('#part-switch .opt[data-side=\"computer\"]').click(), 1)")
    b.sleep(1.0)
    s = state(b)
    x, y = s['cx'], s['cy']
    notches(b, x, y, 100, 10)
    b.sleep(1.5)
    b.page("""(() => { const whole = structuredClone(__core.model.raw());
      window.__computer = (on) => { const m = structuredClone(whole); if (!on) m.host.computer = null; __core.model.replace(m);
        return 1; }; return 1; })()""")
    side = "document.querySelector('sv-knob').hasAttribute('data-computer') ? 'computer' : 'device'"
    on_it = []
    device = b.page('__core.model.raw().device.volume.raw')
    for _ in range(6):
        was, now = turn(b, lambda: b.page('__computer(true)'), lambda: notches(b, x, y, -100, 3),
                        lambda: b.sleep(0.15), lambda: on_it.append([b.ev(side), state(b)['raw']]),
                        lambda: b.page('__computer(false)'), lambda: notches(b, x, y, -100, 4))
        # (news of the computer that was on its way puts it back)
        if b.ev(side) == 'device':
            break
    check("a turn on the computer's dial during which the computer goes does not go on at the device's",
          on_it[-1] == ['computer', was['raw'] + 3] and b.ev(side) == 'device' and now['raw'] == device, [was, on_it, now, device])
finally:
    b.close()
    both.stop()

# a cap held in [web] max_volume_db holds a click too
capped = common.Daemon('gungnir2-v2', web='auth = "none"\nmax_volume_db = -40.0')
b = make(capped)
try:
    s = state(b)
    check('the cap shows on the dial', s['cap'] is not None and s['cap'] < s['hi'], s)
    _, (x, y) = at_frac(s, 0.70)
    b.click(x, y)
    b.sleep(1.2)
    got = state(b)
    check('a click above the cap lands at the cap', got['raw'] == s['cap'], [s['cap'], got])
finally:
    b.close()
    capped.stop()

# a tap under touch emulation jumps like a click
if browser == 'chromium':
    tap = common.Daemon('gungnir2-v2')
    b = common.Chromium(size=(390, 844), touch=True,
                        args=['--disable-features=OverscrollHistoryNavigation'])
    try:
        b.goto(tap.url + '?effects=off', settle=1.0)
        b.ev(HOOK)
        b.sleep(0.5)
        s = state(b)
        step, (x, y) = at_frac(s, 0.35)
        b.send('Input.dispatchTouchEvent', {'type': 'touchStart',
                                            'touchPoints': [{'x': x, 'y': y}]})
        b.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        b.sleep(1.0)
        got = state(b)
        check('a tap on the ring jumps like a click', got['raw'] == step, [step, got])
    finally:
        b.close()
        tap.stop()
done('knob_click.py', timed=False)
