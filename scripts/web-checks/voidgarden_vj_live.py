# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's live VJ end to end in a browser: the real conductor stepped by the
real feed drives the real post chain, and every forced word of the address fires and ends. A cell is one engine
at one tier (`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software
renderer. The word sessions (one per word) run in the webgl2 cell; the webgpu cell runs one combined session
(`moment:shatter,hit:freeze` then `warp:portal`), the theme switch and `vj:off`, since the conductor is the same
JavaScript in both and the drawing checks (moments, hits, drift) cover each engine. The budget is held at its top step (`driver.hold(0, 60)`), so a slow frame does not shed the rungs a
forced word would then wait on. A recorder on the page's `step` events keeps, per step, the beat's bar, the
slots of `V`, the VJ's events and the wall time since the step before.
  every_forced_word_fires_on_a_downbeat_and_ends
                                   `moment:<each>` (with a hit and a part forced beside it), `hit:<each>`,
                                   `part:<each>`, `warp:<each>` and `title`: the slot shows the word on a step
                                   where the bar changed, and clears again on a step less than 1 s after the one
                                   before (an end by a gap does not count: the word comes again two bars later, and that
                                   time is read), a moment on a downbeat; a part shows as `V.part`; the title
                                   event comes once; a warp's world change arrives (a `reseed` with `jump`)
  never_a_moment_with_a_warp       in every session: never a moment and a warp (or a moment and a drift it did
                                   not start) on one step; a forced moment starves a forced warp (same downbeat)
  theme_switch_mid_drift_and_mid_freeze
                                   the scene left for Night drive in the middle of a drift the conductor started
                                   and again in a freeze hit: no page error, the next theme draws, the held
                                   targets and the drift's field target are disposed
  remount_is_neutral               the scene mounted again starts neutral
  vj_off_stays_neutral             `vj:off`: no state to read, every recorded step neutral
Usage: python3 voidgarden_vj_live.py chromium|firefox [webgl2,webgpu] [--only words|switch|off]"""
import json
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if a in ('webgl2', 'webgpu', 'webgl2,webgpu')] or ['webgl2,webgpu'])[0].split(',')
ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None

MOMENTS = ['bullet', 'stutter', 'rewind', 'planet', 'shatter', 'screens', 'inverse', 'blackout', 'wire', 'drift', 'rise']
HITS = ['white', 'black', 'plug', 'negative', 'strobe', 'tear', 'freeze', 'blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash', 'crash', 'roll']
WARPS = ['streaks', 'portal', 'fold', 'flash', 'drift', 'dip']
PARTS = ['build', 'drop', 'groove', 'break', 'newtrack']
# the longest a session waits for all its forced words to show and clear (s)
WAIT = 60.0
# the longest the switch waits for its effect to be on (s): a forced word waits for a downbeat and the next world's compile,
# minutes by the clock on a busy software page; the wait ends as soon as it is on
ON_S = 300.0

# the page's steps, one record each: the bar (the beat over 4), whether it changed, the slots of V and the VJ's events
REC = """(() => { window.__rec = []; let prev = null, last = null;
  window.__vgSteps.addEventListener('step', (e) => { const s = e.detail, V = s.vj;
    const bar = Math.floor(s.director.beat / 4);
    const at = e.timeStamp, gap = last === null ? 0 : at - last; last = at;
    window.__rec.push({ bar, gap, down: prev !== null && bar !== prev, m: V.moment.kind, h: V.hit.kind, w: V.warp.kind,
      dr: V.drift.on, part: V.part, level: V.level, hold: V.hold,
      ev: s.events.filter((x) => x.type.startsWith('vj-') || x.type === 'reseed')
        .map((x) => x.type + ':' + (x.kind || x.part || x.cat || '') + (x.jump ? ':jump' : '')) });
    prev = bar; });
  return 1; })()"""
# a held target (a capture makes its memory) and the drift's field say so when they are disposed
HELD = """(() => { const post = __core.theme.driver.post(); if (!post) return null;
  window.__held = { disposed: 0, field: 0 };
  post.held.capture();
  for (const target of post.held) target.addEventListener('dispose', () => { window.__held.disposed++; });
  const field = post.stages.drift.field;
  if (field) field.addEventListener('dispose', () => { window.__held.field++; });
  return [post.held[0].width, !!field]; })()"""
PICK = """(() => { __core.frame.openPicker();
  document.querySelector('#picker .tcard[data-theme=THEME]').click(); return 1; })()"""
LEFT = """({ id: __core.theme.id, disposed: window.__held ? window.__held.disposed : null,
  field: window.__held ? window.__held.field : null, canvas: !!document.querySelector('#vg-scene') })"""
VJ = f'{DRIVER}.perf().vj'
# V as of the first steps after a mount, kept by the page itself, started before the mount: a page drawn in software
# answers the browser channel seconds later, and steps for seconds before its first draw, when a forced word may have fired
WATCH_FIRST = f"""(() => {{ window.__first = null; const look = () => {{
  const p = __core.theme.id === 'voidgarden' ? {DRIVER}?.perf?.() : null;
  if (p && p.steps >= 1 && p.vj) window.__first = {{ ...p.vj, steps: p.steps }}; else requestAnimationFrame(look); }};
  requestAnimationFrame(look); return 1; }})()"""


def start(b, d, words, cell):
    """The scene loaded with `words`, drawing, its budget held at the top step, the recorder on."""
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    # the recorder is on before the first step: a forced word fires on the first downbeat, and a slow engine that
    # waited for its tier and its draws first would join after it, at a step that already shows the word
    poll(lambda: b.page('!!window.__vgSteps'), 30.0, 0.1)
    b.page(REC)
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    ok = tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)
    b.page(f'{DRIVER}.hold(0, 60)')
    return ok


def rec(b):
    return b.page('window.__rec') or []


def first(records, slot, kind, after=0):
    for i in range(after, len(records)):
        if records[i][slot] == kind:
            return i
    return None


def clearing(records, slot, kind, since):
    """The first step after `since` where the slot no longer shows `kind` (None if it never clears)."""
    for i in range(since, len(records)):
        if records[i][slot] != kind:
            return i
    return None


def whole(records, slot, kind):
    """The steps `kind` shows on first and is cleared on, of the first time it ends by itself. A step over 1 s after the one before (a
    software renderer that builds a program, 7 to 12 s for the longest) ends every effect by the gap, and a forced word comes again
    two bars after its end. Where no time ends by itself: those of the first time it shows (None for what never comes)."""
    once = None
    i = first(records, slot, kind)
    while i is not None:
        j = clearing(records, slot, kind, i)
        once = once or (i, j)
        if j is None:
            break
        if records[j]['gap'] < 1000:
            return i, j
        i = first(records, slot, kind, j)
    return once or (None, None)


def wanted(records, want):
    """Whether every (slot, kind) of `want` has shown and ended by itself in `records`."""
    for slot, kind in want:
        if slot == 'part':
            if first(records, 'part', kind) is None:
                return False
            continue
        if slot == 'title':
            if not any('vj-title:' in e for r in records for e in r['ev']):
                return False
            continue
        j = whole(records, slot, kind)[1]
        if j is None or records[j]['gap'] >= 1000:
            return False
    return True


def session(b, d, cell, words, want):
    """Load `words`, wait for every `want` to show and end by itself; returns the records."""
    ready = start(b, d, words, cell)
    check(f'[{cell}] {words}: the scene is on the {cell} tier and drew', ready)
    poll(lambda: wanted(rec(b), want), WAIT, 0.5)
    return rec(b)


def judge(cell, words, records, want):
    for slot, kind in want:
        if slot == 'title':
            titles = sum(e == 'vj-title:' for r in records for e in r['ev'])
            check(f'[{cell}] {words}: the title is asked for, once', titles == 1, titles)
            continue
        if slot == 'part':
            check(f'[{cell}] {words}: the part {kind} shows', first(records, 'part', kind) is not None,
                  [r['part'] for r in records[-3:]])
            continue
        i, j = whole(records, slot, kind)
        check(f'[{cell}] {words}: {slot} {kind} fires', i is not None, [r[slot] for r in records[-3:]])
        if i is None:
            continue
        # a pulled plug begins before the downbeat, so that the picture is back on it
        # (each time it came up to the one that is read: the ones a gap cut off began on the beat too)
        off = [k for k in range(i + 1) if records[k][slot] == kind and (k == 0 or records[k - 1][slot] != kind) and not records[k]['down']]
        if kind != 'plug':
            check(f'[{cell}] {words}: {slot} {kind} fires on a downbeat (the bar changed on its first step)',
                  not off, records[max(0, (off or [i])[0] - 1):(off or [i])[0] + 1])
        check(f'[{cell}] {words}: {slot} {kind} ends', j is not None, len(records) - i)
        if j is None:
            continue
        if kind == 'plug':
            check(f'[{cell}] {words}: {slot} {kind} ends on a downbeat (the picture is back on the bar\'s first step)',
                  records[j]['down'], records[j - 1:j + 1])
        # a step over 1 s after the one before ends every effect by a gap: not the word's own end
        check(f'[{cell}] {words}: {slot} {kind} ends by itself (the clearing step came {round(records[j]["gap"])} ms after the one before)',
              records[j]['gap'] < 1000, records[j - 1:j + 1])
        # a drift ends with its warp or its own bars, a rewind may end at its 4 s cap off the bar
        if slot == 'm' and kind not in ('drift', 'rewind'):
            check(f'[{cell}] {words}: moment {kind} ends on a downbeat step', records[j]['down'], records[j - 1:j + 1])


def combined(b, d, cell):
    # the webgpu cell: a moment and a hit together, then a warp
    for words, want in (('moment:shatter,hit:freeze', [('m', 'shatter'), ('h', 'freeze')]),
                        ('warp:portal', [('w', 'portal')])):
        records = session(b, d, cell, words, want)
        judge(cell, words, records, want)
        both = [i for i, r in enumerate(records) if r['m'] and r['w']]
        check(f'[{cell}] {words}: never a moment with a warp (steps {both[:3]})', not both, both[:3])


def sessions(b, d, cell):
    # every moment, with a hit and a part forced beside it (the hits and the parts each appear in turn); the
    # drift moment also has the portal warp, which comes after it (the two are never in force together)
    paired = set()
    shown = set()  # the hits that showed in some session
    for i, moment in enumerate(MOMENTS):
        hit = HITS[i % len(HITS)]
        part = PARTS[i % len(PARTS)]
        words = f'moment:{moment},hit:{hit},part:{part}'
        want = [('m', moment), ('h', hit), ('part', part)]
        if moment == 'drift':
            words = f'moment:drift,warp:portal,part:{part}'
            want = [('m', 'drift'), ('w', 'portal'), ('part', part)]
        else:
            paired.add(hit)
        records = session(b, d, cell, words, want)
        judge(cell, words, records, want)
        shown |= {r['h'] for r in records if r['h']}
        both = [i for i, r in enumerate(records) if r['m'] and (r['w'] or (r['dr'] and r['m'] != 'drift'))]
        check(f'[{cell}] {words}: never a moment with a warp, nor with a drift it did not start (steps {both[:3]})',
              not both, both[:3])
    # every hit the moments' rows did not reach (the drift row drops its hit, and there are more hits than moments), one on its own
    for i, hit in enumerate(h for h in HITS if h not in paired):
        part = PARTS[i % len(PARTS)]
        words = f'hit:{hit},part:{part}'
        want = [('h', hit), ('part', part)]
        records = session(b, d, cell, words, want)
        judge(cell, words, records, want)
        shown |= {r['h'] for r in records if r['h']}
    missing = [h for h in HITS if h not in shown]  # a later list change cannot drop a word silently
    check(f'[{cell}] every_forced_word_fires_on_a_downbeat_and_ends: every hit of the list was forced and showed (missing {missing})', not missing, missing)
    # every warp but the portal, the title once with the first (the first also has a bullet before it)
    for i, warp in enumerate(['streaks', 'fold', 'flash', 'drift', 'dip']):
        words = f'warp:{warp}' + (',moment:bullet,title' if i == 0 else '')
        want = [('w', warp)] + ([('m', 'bullet'), ('title', '')] if i == 0 else [])
        records = session(b, d, cell, words, want)
        judge(cell, words, records, want)
        check(f'[{cell}] {words}: the world changed (a reseed with jump)',
              any(e.startswith('reseed') and e.endswith(':jump') for r in records for e in r['ev']),
              [e for r in records for e in r['ev']][:6])
        both = [i for i, r in enumerate(records) if r['m'] and r['w']]
        check(f'[{cell}] {words}: never a moment with a warp (steps {both[:3]})', not both, both[:3])


def switch_theme(b, d, cell):
    for what, words, ready in (
            # past its first pass: that one gives the field target its size, and three's setSize disposes the target it sizes, which
            # would count as one more
            ('a conductor-started drift', 'warp:drift',
             f'{VJ} && {VJ}.drift && {DRIVER}.post().stages.drift.passes > 0'),
            ('a freeze hit', 'hit:freeze', f'{VJ} && {VJ}.hit === "freeze"')):
        # no atmosphere: noir's pass (a world hook the chain takes with the visit) rebuilds the chain, which frees the drift's
        # field target once more than this check counts
        start(b, d, f'{words},world:ground,atmo:none', cell)
        mid = bool(poll(lambda: b.page(ready), ON_S, 0.05))
        check(f'[{cell}] {what} is on', mid, b.page(VJ))
        held = b.page(HELD)
        check(f'[{cell}] [{what}] the capture makes the held targets and the drift has its field target', bool(held) and held[1], held)
        b.page(PICK.replace('THEME', 'nightdrive'))
        poll(lambda: b.page('__core.theme.id') == 'nightdrive', 20.0, 0.1)
        left = b.page(LEFT)
        check(f'[{cell}] [{what}] the scene is left in the middle of it: Night drive is on show, the canvas is gone',
              left['id'] == 'nightdrive' and left['canvas'] is False, left)
        check(f'[{cell}] [{what}] both held targets and the drift field are disposed',
              left['disposed'] == 2 and left['field'] == 1, left)
        draws = poll(lambda: b.page(f'{DRIVER}.perf().draws'), 10.0)
        check(f'[{cell}] [{what}] the next theme draws',
              bool(draws) and poll(lambda: b.page(f'{DRIVER}.perf().draws') > draws + 3, 10.0), draws)
        found = vb.logs(b)
        check(f'[{cell}] [{what}] no page error, console error or warning', found == [], found[:4])
        b.page(WATCH_FIRST)
        b.page(PICK.replace('THEME', 'voidgarden'))
        back = poll(lambda: b.page('__core.theme.id') == 'voidgarden', 20.0, 0.1) and 'voidgarden'
        check(f'[{cell}] [{what}] the scene is back on show', back == 'voidgarden', back)
        state = poll(lambda: b.page('window.__first'), 40.0, 0.1)
        # the remount keeps the address's words, so a forced word may fire at its first downbeat: the first step is neutral
        check(f'[{cell}] [{what}] remount_is_neutral: the scene mounted again starts with no moment, hit or hold, no drain',
              bool(state) and state['moment'] is None and state['hit'] is None and not state['hold'] and state['drain'] < 0.05, state)


def vj_off(b, d, cell):
    ready = start(b, d, 'vj:off,moment:bullet,hit:white', cell)
    check(f'[{cell}] vj:off: the scene drew', ready)
    # a software WebGPU page takes about two steps a second at the top rung: the wait is for the steps, not a clock
    poll(lambda: len(rec(b)) > 120, 120.0, 0.5)
    records = rec(b)
    state = b.page(VJ)
    check(f'[{cell}] vj:off leaves no state to read', state is None, state)
    live = [i for i, r in enumerate(records) if r['m'] or r['h'] or r['w'] or r['dr'] or r['part'] or r['hold'] or r['ev']]
    check(f'[{cell}] vj:off stays neutral over {len(records)} steps (no slot, part, hold or event)', len(records) > 60 and not live, live[:3])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    # a coarse picture: this check reads when things begin and end, and a step over 1 s ends every effect. At density 1 a
    # software page's steps come close to that second on a busy machine
    b = vb.make(cell, size=(640, 400), dpr=0.6)
    try:
        if ONLY in (None, 'words'):
            (sessions if cell == 'webgl2' else combined)(b, d, cell)
        if ONLY in (None, 'switch'):
            switch_theme(b, d, cell)
        if ONLY in (None, 'off'):
            vj_off(b, d, cell)
        csp = b.page('window.__vg.csp')
        check(f'[{cell}] no CSP violation', csp == [], csp)
        found = vb.logs(b)
        check(f'[{cell}] no console error or warning, no page error', found == [], found[:4])
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_vj_live.py')
