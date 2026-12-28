# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The hands and the sample data of the checks that press, drag, hold and wheel on the computer's
controls (computer_*.py), and the pointer hands tone_drag.py uses too. Not run by itself. The engine
is the check's first argument (chromium by default).

  FLEET, PLAN, EXTRA       a sample amp; the points `seed` puts in the computer's EQ
  HOOK                     keeps every write the page posts in `window.__posts`, as
                           [url, body, status, time]
  make, posts, forget      a browser with HOOK; the writes so far; forget them
  tap, errors, seed        a click in the middle of an element; the page's errors; fill the EQ
  press, move, release     Chromium's own mouse
  gesture, hold, wheel     the same in either engine
  path_to                  the places a move from one point to the next goes through
  a_full_table             a case: a tap on a full EQ table says the most it holds and writes nothing"""
import json
import math
import sys
import time

import common
from tally import check, poller

browser = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
poll = poller(6.0)

FLEET = [('fake-amp', 'Amp', '1112131415161718')]
HOOK = ("window.__posts = []; const f = window.fetch; window.fetch = (...a) => {"
        " if (!(a[1] && a[1].method === 'POST')) return f(...a);"
        " const entry = [String(a[0]), a[1].body, null, performance.now()]; window.__posts.push(entry);"
        " return f(...a).then((r) => { entry[2] = r.status; return r; }); };")
COMPUTER = '__core.model.page().host?.computer'
POINTS = f'{COMPUTER}.eq.points'
CARD = "document.querySelector('.ask')"
# the plan of a non-flat curve: a low shelf, peaks of both signs and a high shelf
PLAN = [('LSC', 105, 5.5, 0.7), ('PK', 180, -2.1, 0.9), ('PK', 1200, -1.8, 1.4), ('PK', 2900, 3.2, 2.0),
        ('PK', 5600, -4.0, 3.1), ('PK', 8900, 2.4, 2.5), ('HSC', 10000, -1.5, 0.7)]
EXTRA = [('PK', round(40 * 1.28 ** i), 1.0 + (i % 3), 1.0) for i in range(9)]


def bare(body):
    """A point write's body without its `slot` (which names the point and is checked on its own)."""
    return {k: v for k, v in body.items() if k != 'slot'}


def make(size=(1280, 1100), hook=HOOK):
    b = (common.Chromium if browser == 'chromium' else common.Firefox)(size=size)
    b.preload(hook)
    return b


def errors(b):
    """The page's errors, but for the console's lines about the refusal the question check makes on purpose."""
    found = b.errors if browser == 'chromium' else b.collect_errors()
    return [e for e in found if 'status of 409' not in e]


def posts(b, route=None):
    log = b.page('window.__posts.map((p) => [p[0], JSON.parse(p[1] || "null"), p[2], p[3]])')
    return [p for p in log if route is None or p[0].startswith(route)]


def forget(b):
    b.page('window.__posts.length = 0')


def tap(b, selector):
    b.page(f"document.querySelector({json.dumps(selector)}).scrollIntoView({{ block: 'center' }})")
    time.sleep(0.15)
    x, y = common.center(b, selector)
    b.click(x, y)
    time.sleep(0.4)


def seed(b, count, rest=0.5, wait=6.0):
    """The EQ holds `count` points (a spread of peaks and the two shelves), through the actions;
    `rest` seconds for the page to settle, `wait` the most seconds for the points to arrive."""
    have = b.page(f'{POINTS}.length')
    for kind, f, g, q in (PLAN + EXTRA)[have - 1:count - 1]:
        b.page(f"__core.actions.computer.addPoint({{ type: {json.dumps(kind)}, f: {f}, g: {g}, q: {q} }}).then(() => 1)")
        time.sleep(0.15)
    poll(lambda: b.page(f'{POINTS}.length') >= count, wait)
    time.sleep(rest)
    forget(b)


# ------------------------------------------------------------------------------ pointer input

def mouse_chromium(b, kind, x, y, button='left', buttons=0, **extra):
    b.send('Input.dispatchMouseEvent', {'type': kind, 'x': x, 'y': y, 'button': button,
                                        'buttons': buttons, 'clickCount': 1, **extra})


def press(b, x, y, button='left'):
    """Chromium only: the button goes down at (x, y) and stays down."""
    mouse_chromium(b, 'mouseMoved', x, y)
    mouse_chromium(b, 'mousePressed', x, y, button, 1 if button == 'left' else 2)


def move(b, x, y, button='left'):
    mouse_chromium(b, 'mouseMoved', x, y, button, 1 if button == 'left' else 2)
    b.sleep(0.03)


def release(b, x, y, button='left'):
    mouse_chromium(b, 'mouseReleased', x, y, button, 0)


def path_to(x, y, to, step=4):
    out = []
    px, py = x, y
    for tx, ty in to:
        n = max(1, int(math.hypot(tx - px, ty - py) // step))
        out += [(px + (tx - px) * i / n, py + (ty - py) * i / n) for i in range(1, n + 1)]
        px, py = tx, ty
    return out


def gesture(b, x, y, to, button='left', step=4, pause=0.0):
    """A press at (x, y), moves in about `step` px steps through the points of `to` (a list) and a
    release at the last one; `pause` seconds between the moves (Firefox)."""
    path = path_to(x, y, to, step)
    if browser == 'chromium':
        press(b, x, y, button)
        for mx, my in path:
            move(b, mx, my, button)
        release(b, *path[-1], button)
    else:
        code = 0 if button == 'left' else 2
        acts = [{'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
                {'type': 'pointerDown', 'button': code}]
        for mx, my in path:
            acts.append({'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(mx), 'y': int(my)})
            if pause:
                acts.append({'type': 'pause', 'duration': int(pause * 1000)})
        acts.append({'type': 'pointerUp', 'button': code})
        b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse',
                                          'parameters': {'pointerType': 'mouse'}, 'actions': acts}]})
    b.sleep(1.2)


def wheel(b, x, y, dy, rest=0.5):
    if browser == 'chromium':
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y})
        b.send('Input.dispatchMouseEvent', {'type': 'mouseWheel', 'x': x, 'y': y, 'deltaX': 0, 'deltaY': dy})
    else:
        b._post('/actions', {'actions': [{'type': 'wheel', 'id': 'wheel', 'actions': [
            {'type': 'scroll', 'x': int(x), 'y': int(y), 'deltaX': 0, 'deltaY': int(dy),
             'duration': 0, 'origin': 'viewport'}]}]})
    b.sleep(rest)


def hold(b, x, y, secs):
    if browser == 'chromium':
        press(b, x, y)
        b.sleep(secs)
        release(b, x, y)
    else:
        b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
            {'type': 'pointerDown', 'button': 0}, {'type': 'pause', 'duration': int(secs * 1000)},
            {'type': 'pointerUp', 'button': 0}]}]})
    b.sleep(0.6)


# ------------------------------------------------------------------------------- a shared case

def a_full_table(b, d, load, flip, state, rest=0.5):
    """With sixteen points a tap on empty ground adds nothing and says how many the EQ holds at most.
    `load`, `flip` and `state` are the theme's own; `rest` as in `seed`."""
    name = 'a_tap_on_a_full_table_says_so'
    load(b, d)
    flip(b, 'computer')
    seed(b, 16, rest)
    s = state(b)
    px, py, pw, ph = s['plot']
    spot = None
    for fx in (0.05, 0.12, 0.3, 0.45, 0.62, 0.78, 0.9, 0.97):
        for fy in (0.06, 0.94, 0.12, 0.88, 0.25, 0.75):
            x, y = px + fx * pw, py + fy * ph
            if all(math.hypot(x - mx, y - my) > 20 for mx, my in s['marks'].values()):
                spot = (x, y)
                break
        if spot:
            break
    most = b.page(f'{COMPUTER}.eq.max')
    forget(b)
    b.click(*spot)
    said = poll(lambda: b.page("[...document.querySelectorAll('#toasts .toast')].map((t) => t.dataset.text)") or None)
    check(f'{name}: a tap says the most the daemon holds', said == [f'{most} is the most'] and most is not None, [said, most])
    check(f'{name}: and writes nothing', posts(b, 'api/v1/host/eq/points') == [], posts(b))
