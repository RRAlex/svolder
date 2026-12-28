# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The page readers and drawing hands of the checks that stroke Ember's smoke (notes.py,
notes_tune.py, sources.py, haze.py). Not run by itself. The engine is the check's first argument
(chromium when there is none or it is a flag).

  make(**kw)                   a browser of the engine
  pg, do, val                  an expression in the page's own realm; statements; a value or a default
  errors                       the page's errors
  load(b, url, wait, page=)    load a page, run the check's `page` statements and wait for the effects module
  stroke, line                 a pointer stroke through a list of places; the places of a straight one
  knob, dial, dot_of           the knob's range, its circle and where its dot is
  notes, stamped               the smoke's note counters (the page's `__st`)"""
import sys

import common

browser = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('--') else 'chromium'
shown = 0


def make(**kw):
    if browser == 'chromium':
        return common.Chromium(**kw)
    return common.Firefox(**kw)


def pg(b, expr):
    """An expression's value in the page's own realm (Firefox's WebDriver scripts run in a sandbox
    with module maps of their own, so there it goes through WebDriver BiDi)."""
    return b.page(expr)


def do(b, js):
    """Run statements in the page's realm."""
    return pg(b, f'(() => {{ {js} }})()')


def val(b, expr, default=None):
    """An expression's value, or `default` when it throws (a missing feature is a FAIL, not a
    crash)."""
    global shown
    try:
        return pg(b, expr)
    except Exception as e:  # noqa: BLE001
        if shown < 3:
            shown += 1
            print('      (error:', str(e)[:300].replace('\n', ' '), ')')
        return default


def errors(b):
    """Page errors: Chromium's CDP events; Firefox's BiDi preload collector, read in the page's
    realm (the collector lives there)."""
    if browser == 'chromium':
        return b.errors
    try:
        return b.errors + (pg(b, 'window.__errs || []') or [])
    except Exception as e:  # noqa: BLE001
        return b.errors + [f'collector unreadable: {e}']


def load(b, url, wait=3.0, *, page, before=None):
    """`before` is an expression read once the module is there."""
    b.goto(url, settle=0.8)
    do(b, page)
    for _ in range(50):
        if val(b, 'window.__fx !== null', False):
            break
        b.sleep(0.1)
    if before:
        val(b, before)
    b.sleep(wait)


def stroke(b, pts, pressed, ms=16):
    """A pointer stroke through `pts` (viewport px): real pointer events, a button held when
    `pressed`."""
    if browser == 'chromium':
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': pts[0][0], 'y': pts[0][1]})
        if pressed:
            b.send('Input.dispatchMouseEvent', {
                'type': 'mousePressed', 'x': pts[0][0], 'y': pts[0][1],
                'button': 'left', 'buttons': 1, 'clickCount': 1})
        for x, y in pts[1:]:
            b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y,
                                                'buttons': 1 if pressed else 0,
                                                **({'button': 'left'} if pressed else {})})
            b.sleep(ms / 1000)
        if pressed:
            b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': pts[-1][0],
                                                'y': pts[-1][1], 'button': 'left', 'buttons': 0,
                                                'clickCount': 1})
        return
    acts = [{'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(pts[0][0]),
             'y': int(pts[0][1])}]
    if pressed:
        acts.append({'type': 'pointerDown', 'button': 0})
    for x, y in pts[1:]:
        acts.append({'type': 'pointerMove', 'duration': ms, 'origin': 'viewport', 'x': int(x),
                     'y': int(y)})
    if pressed:
        acts.append({'type': 'pointerUp', 'button': 0})
    b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse',
                                      'parameters': {'pointerType': 'mouse'}, 'actions': acts}]})


def line(x0, y0, x1, y1, n):
    return [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n + 1)]


def knob(b):
    return b.ev("(() => { const k = document.querySelector('sv-knob');"
                " return { raw: k.raw, lo: k.lo, hi: k.hi }; })()")


def dial(b):
    return b.ev("(() => { const k = document.querySelector('sv-knob').geometry();"
                " return [k.cx, k.cy, k.radius]; })()")


def dot_of(b):
    """Where the knob's dot is now, from its own angle (as the page computes it)."""
    return b.ev("(() => { const k = document.querySelector('sv-knob'), g = k.geometry();"
                " const a = k.angle(k.raw) * Math.PI / 180;"
                " return [g.cx + g.radius * Math.sin(a), g.cy - g.radius * Math.cos(a)]; })()")


def notes(b):
    """The smoke's note counters: stamped, live, last (or {} before the first)."""
    return (val(b, 'window.__st()', None) or {}).get('notes') or {}


def stamped(b):
    return notes(b).get('stamped', -1)
