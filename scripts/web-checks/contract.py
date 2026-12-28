# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The contract every theme passes (design section 8), in one browser. One short pass for each theme
the page lists (`svolder-themes`), driven only through the theme's test driver (`theme.driver`:
reach, operate, shown, state), judged by what the fake daemon holds and what the theme shows, never
by pixels or positions:
  volume_up_and_down, mute, a_band_change, a_preset_applied, the_device_lost_and_back,
  the_link_state_is_in_words_beside_the_name (the driver's `linkWords()`),
  a_refused_write (a write the daemon refuses, its words shown),
  a_refused_write_keeps_the_volume and _the_meters (what is read again after it is another level: the
  volume and an amp's meters stay on the page and show it),
  a_held_plus_keeps_pace (a fake Kara, which walks its volume at 300 ms a step: a `+` kept down by the
  mouse and by Enter ends within 2 steps of the release; Space held is one step), resting_and_waking,
  the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade,
  theme_query_switches_and_is_kept, and the same pass as a guest (every operate sends no request
  and toasts "Sign in to change this").
Also: the core's members are pinned (the core object has these and no others), and the menu button
is shown, big enough, on top and inside the window in every theme and on every kind of device, at
a desktop and a phone size.
Usage: python3 contract.py chromium|firefox"""
import json
import os
import sys
import time

import common
from voidgarden_base import STILL
from tally import check, done, poller

browser = sys.argv[1] if len(sys.argv) > 1 else 'chromium'


# While iterating on one theme: WEB_CHECK_THEMES=paper limits the pass to the named themes.
ONLY = set(filter(None, os.environ.get('WEB_CHECK_THEMES', '').split(',')))
FLEET = [('fake-amp', 'Amp', '1112131415161718'), ('fake-five', 'Five', '2122232425262728'),
         ('fake-mono', 'Mono', '3132333435363738'), ('lokimax', 'Loki Max', '4142434445464748')]
# the members of `core`, which every theme may rely on and none may find missing
CORE = ['actions', 'analysis', 'analysisWave', 'ask', 'climb', 'clock', 'computer', 'curve', 'drag', 'driver', 'eq', 'frame',
        'freeze', 'hold', 'keys', 'levels', 'lifecycle', 'modal', 'model', 'mounted', 'plot', 'popups', 'prefs', 'registry', 'remount', 'repeat',
        'router', 'scheme', 'stream', 'theme', 'title', 'toneNote', 'words']
# the members of the parts of `core` a theme builds on, pinned like the core's own: the drag's
# helpers and the hand's makers, the computer's side, the actions and the computer's actions
CORE_DRAG = ['AXIS_HOLD_PX', 'BAND_PARAM', 'LABEL_GAP_PX', 'POINT_KEYS', 'POINT_TYPES', 'Q_HALVES_PX',
             'REACH', 'WHEEL_STEP_PX', 'ZERO_HOLD_PX', 'bandSteps', 'bandWriter', 'computerSteps',
             'createDrag', 'editCell', 'grab', 'isLong', 'labelAt', 'labelWords', 'markersIn',
             'plotMap', 'pointDrag', 'pointValues', 'pointWriter', 'startOf', 'stepAgainst', 'table',
             'touchWatch', 'wheelSteps']
CORE_CURVE = ['F_MAX', 'F_MIN', 'PEAK_SHOWN_DB', 'POINTS', 'RANGE_DB', 'VIEW_HEIGHT', 'VIEW_WIDTH',
              'clippingPeak', 'dbAt', 'hzAt', 'linePath', 'logFreqs', 'markerPoint', 'peakDb',
              'peakWords', 'responseDb', 'xOf', 'yOf']
CORE_COMPUTER = ['addAt', 'bypassOf', 'drawable', 'eqOf', 'flip', 'kept', 'levelsOf', 'nextFree',
                 'on', 'pick', 'picked',
                 'repick', 'resync', 'side', 'switchOf', 'tone', 'toneOf', 'track', 'view',
                 'volumeOf']
CORE_ACTIONS = ['applySetting', 'autoEqImport', 'autoEqPreview', 'autoEqSearch', 'autoEqUpload',
                'canWrite', 'computer', 'connect', 'deletePreset', 'holdVolume', 'hops', 'identify',
                'makeDefault', 'overwritePreset', 'press', 'recallPreset', 'recallSlot', 'refuse',
                'removeDevice', 'renameDevice', 'renamePreset', 'savePreset', 'saveSlot',
                'setBand', 'setControl', 'setLoudness', 'setMode', 'setPassphrase', 'setProfile',
                'setVolume', 'showDevice', 'signInPrompt', 'signOut', 'stopClimb', 'walk']
CORE_ACTIONS_COMPUTER = ['addNext', 'addPoint', 'cell', 'crossfeedAsked', 'current', 'deletePreset',
                         'follow', 'free', 'loudnessAsked', 'nudge', 'onCrossfeedRefusal', 'onLoudnessRefusal',
                         'onSpeakersRefusal', 'onTubeRefusal', 'recallPreset', 'removePoint',
                         'renamePreset', 'resyncSpeakers', 'savePreset', 'setBypass',
                         'setComputerLoudness', 'setCrossfeed', 'setMode', 'setMute',
                         'setPoint', 'setSpeakers', 'setTube', 'setVolume', 'speakersAsked',
                         'speakersCatalogue', 'speakersFetch', 'speakersForget', 'speakersImport',
                         'step', 'stepPoint', 'toggleMute', 'tubeAsked']
# the hand `core.eq.points` makes, the table `core.eq.table` makes, the flow of a typed cell and
# the computer's view of a page that has the computer's side
CORE_HAND = ['active', 'begin', 'blur', 'burst', 'canGrab', 'cancel', 'destroy', 'down', 'dropTap',
             'escape', 'finishBurst', 'key', 'lost', 'move', 'session', 'step', 'switched',
             'touchEnd', 'touchMove', 'touchStart', 'up', 'watchTouch', 'wheel']
CORE_TABLE = ['keep', 'pick', 'reset', 'restore', 'reveal', 'scrolled', 'updateMore']
CORE_VIEW = ['eq', 'picked', 'side', 'sw', 'tone', 'volume', 'writes']
# the stack of modals, the router of the history and the frame, which every popup and theme stand on
CORE_MODAL = ['close', 'closeAll', 'key', 'open', 'opened']
CORE_ROUTER = ['close', 'open', 'pushState', 'register', 'shown', 'state', 'step']
CORE_FRAME = ['anchor', 'closeMenu', 'closePicker', 'covered', 'dismissToast', 'fade',
              'inMenu', 'keyTable', 'lastFocus', 'menuOwns', 'openMenu', 'openPicker', 'realign',
              'toast', 'zoneNames']
CORE_FREEZE = ['createLive', 'createRelease', 'keeper']
# the stream, the popups, the key table's hands with the frame's own list (`frame`), the checks'
# driver and the clock
CORE_STREAM = ['batch', 'close', 'follow', 'followed', 'needed', 'open', 'renamed', 'want']
CORE_POPUPS = ['add', 'listed', 'names', 'openDevice']
CORE_KEYS = ['bind', 'frame', 'listed', 'zoneOf', 'zonesOf']
CORE_DRIVER = ['controls', 'reach', 'shown']
CORE_CLOCK = ['AGES_EVERY_MS', 'clockOffset', 'daemonClock', 'daemonNow', 'elapsedUs', 'fraction', 'tickAges', 'timeWords']
# `core.eq` (the tone control's hands) and its three parts: the band drag is the drag's own functions,
# the point drag and the table are makers that carry their helpers. `core.drag` is its old name, pinned
CORE_EQ = ['bands', 'points', 'table']
_NOT_BANDS = {'POINT_KEYS', 'POINT_TYPES', 'editCell', 'isLong', 'labelWords', 'markersIn',
              'pointDrag', 'pointValues', 'table', 'touchWatch'}
CORE_EQ_BANDS = sorted(set(CORE_DRAG) - _NOT_BANDS)
CORE_EQ_POINTS = ['POINT_KEYS', 'markersIn', 'pointValues', 'touchWatch']
CORE_EQ_TABLE = ['POINT_TYPES', 'editCell', 'isLong', 'labelWords']
PAGE_KEYS = {
    'core.freeze': 'Object.keys(__core.freeze)',
    'core.drag': 'Object.keys(__core.drag)',
    'core.eq': 'Object.keys(__core.eq)',
    'core.eq.bands': 'Object.keys(__core.eq.bands)',
    'core.eq.points': 'Object.keys(__core.eq.points)',
    'core.eq.table': 'Object.keys(__core.eq.table)',
    'core.curve': 'Object.keys(__core.curve)',
    'core.computer': 'Object.keys(__core.computer)',
    'core.actions': 'Object.keys(__core.actions)',
    'core.actions.computer': 'Object.keys(__core.actions.computer)',
    'core.modal': 'Object.keys(__core.modal)',
    'core.router': 'Object.keys(__core.router)',
    'core.frame': 'Object.keys(__core.frame)',
    'core.stream': 'Object.keys(__core.stream)',
    'core.popups': 'Object.keys(__core.popups)',
    'core.keys': 'Object.keys(__core.keys)',
    'core.driver': 'Object.keys(__core.driver)',
    'core.clock': 'Object.keys(__core.clock)',
    'the hand of core.eq.points': (
        "(() => { const h = __core.eq.points({ points: () => [] }); const k = Object.keys(h);"
        " h.destroy(); return k; })()"),
    'the table of core.eq.table': (
        "Object.keys(__core.eq.table({ box: () => null, note: () => null, row: () => null,"
        " moreWords: String }))"),
}
EXPECTED_KEYS = {
    'core.freeze': CORE_FREEZE,
    'core.drag': CORE_DRAG, 'core.eq': CORE_EQ, 'core.eq.bands': CORE_EQ_BANDS,
    'core.eq.points': CORE_EQ_POINTS, 'core.eq.table': CORE_EQ_TABLE, 'core.curve': CORE_CURVE, 'core.computer': CORE_COMPUTER,
    'core.actions': CORE_ACTIONS, 'core.actions.computer': CORE_ACTIONS_COMPUTER,
    'core.modal': CORE_MODAL, 'core.router': CORE_ROUTER, 'core.frame': CORE_FRAME,
    'core.stream': CORE_STREAM, 'core.popups': CORE_POPUPS, 'core.keys': CORE_KEYS,
    'core.driver': CORE_DRIVER, 'core.clock': CORE_CLOCK,
    'the hand of core.eq.points': CORE_HAND, 'the table of core.eq.table': CORE_TABLE,
}
COMPUTER_TARGETS = ("import(new URL('assets/core/contract.js', document.baseURI))"
                    ".then((c) => c.computerTargetsOf(__core.model.page()))")
HOOK = ("window.__posts = []; const f = window.fetch; window.fetch = (...a) => {"
        " if (a[1] && a[1].method === 'POST') window.__posts.push([String(a[0]), a[1].body]);"
        " return f(...a); };")
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; window.__driver = m.core.theme.driver;
  return m.core.theme.id; })"""
# the page's visibility is a switch the check holds (the stream rests when it is hidden)
HIDE = """(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  Object.defineProperty(document, 'visibilityState', { configurable: true,
    get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); })()"""
SHOW = """(() => { delete document.hidden; delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange')); })()"""
# the words of an amp's meters where each theme draws them, one for each meter
METERS = {'ember': '#part-meters .m-pct', 'paper': '#p-meters [data-meter]',
          'signal': '#sg-amp-meters [data-meter]', 'nightdrive': '#nd-meters [data-meter]',
          'voidgarden': '#vg-hud [data-row^="meter:"] .vg-h-v'}
# a theme's `+`, and whether a pointer kept down on it steps on (Paper's steps on a click alone)
PLUS = {'ember': ('sv-knob .step[data-step="1"]', True), 'paper': ('#p-volume [data-act="volume-up"]', False),
        'signal': ('#sg-vup', True), 'nightdrive': ('#nd-dash [data-act="volume-up"]', True),
        'voidgarden': ('#vg-vup', True)}
BUTTON = """(() => { const b = document.getElementById('fx-button');
  const box = b.getBoundingClientRect(); const css = getComputedStyle(b);
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return { display: css.display, visibility: css.visibility, opacity: css.opacity,
    faded: b.classList.contains('faded'), size: [box.width, box.height],
    top: at === b || b.contains(at), count: document.querySelectorAll('#fx-button').length,
    inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 0.5
      && box.bottom <= innerHeight + 0.5 }; })()"""


poll = poller(5.0)


def scene_ready(b, theme):
    """Void Garden's scene is ready once it has drawn twice, or stands as the still (no 3D)."""
    if theme == 'voidgarden':
        check(f'{theme}: the scene is ready (its tier is the still, or it has drawn twice)',
              bool(poll(lambda: b.page("(() => { const p = __core.theme.driver.perf(); return !!p && (p.tier === 'none' || p.draws >= 2); })()"), 40.0)),
              b.page('__core.theme.driver.perf()'))


def make(size=(1280, 900), **kw):
    # Chromium without both 3D APIs: Void Garden stands as its still (a live scene on software rendering blocks the page's
    # main thread for seconds at every draw, even in Still, so each driver call takes seconds); Firefox runs the live scene
    b = (common.Chromium(size=size, args=['--disable-3d-apis'], **kw) if browser == 'chromium'
         else common.Firefox(size=size, **kw))
    b.preload(HOOK + STILL)
    return b


def errors(b):
    return b.errors if browser == 'chromium' else b.collect_errors()


def listed(b):
    return [t['id'] for t in b.page('__core.registry.list()')]


def start(b, daemon, theme, query=''):
    """Load the page with `?theme=` and wait for the theme to be on show."""
    b.goto(f'{daemon.url}?theme={theme}&effects=off{query}', settle=1.0)
    mounted = b.page(BOOT)
    check(f'{theme}: the page mounts the theme', mounted == theme, mounted)
    scene_ready(b, theme)
    time.sleep(0.5)


class Pass:
    """One theme on one page of a daemon, driven by its test driver."""

    def __init__(self, b, daemon, theme, name='Gungnir 2'):
        self.b, self.d, self.theme, self.name = b, daemon, theme, name

    def tag(self, check_name):
        return f'{check_name} ({self.theme})'

    def reach(self, target):
        return self.b.page(f'__driver.reach({json.dumps(target)})')

    def operate(self, target, change):
        self.b.page(f'__driver.operate({json.dumps(target)}, {json.dumps(change)})')

    def shown(self, target):
        return self.b.page(f'__driver.shown({json.dumps(target)})')

    def state(self):
        return self.b.page('__driver.state()')

    def link_words(self):
        return self.b.page('__driver.linkWords()')

    def model(self):
        return self.d.model(self.name)

    def posts(self):
        return self.b.page('window.__posts.length')


def volume_and_mute(p):
    vol = p.model()['volume']
    check(p.tag('volume_up_and_down: the volume is reached'),
          p.reach({'control': 'volume'}) is True)
    p.operate({'control': 'volume'}, {'step': 1})
    up = poll(lambda: p.model()['volume']['raw'] == vol['raw'] + 1)
    check(p.tag('volume_up_and_down: a step up raises the daemon\'s volume.raw by one'), up,
          [vol['raw'], p.model()['volume']['raw']])
    # A step starts from the page's own value: the step down waits until the stream has brought
    # the page the value the step up left at the daemon.
    poll(lambda: p.b.page('__core.model.device().volume.raw') == p.model()['volume']['raw'])
    p.operate({'control': 'volume'}, {'step': -1})
    down = poll(lambda: p.model()['volume']['raw'] == vol['raw'])
    check(p.tag('volume_up_and_down: and a step down lowers it again'), down,
          [vol['raw'], p.model()['volume']['raw']])
    check(p.tag('volume_up_and_down: the theme shows the daemon\'s words'),
          poll(lambda: p.shown({'control': 'volume'}) == p.model()['volume']['text']),
          [p.shown({'control': 'volume'}), p.model()['volume']['text']])
    check(p.tag('mute: the mute is reached'), p.reach({'control': 'mute'}) is True)
    p.operate({'control': 'mute'}, {'on': True})
    check(p.tag('mute: it mutes at the daemon'), poll(lambda: p.model()['volume']['muted']))
    poll(lambda: p.b.page('__core.model.device().volume.muted'))
    time.sleep(0.2)
    p.operate({'control': 'mute'}, {'on': False})
    check(p.tag('mute: and unmutes'), poll(lambda: not p.model()['volume']['muted']))


def tone(p):
    check(p.tag('a_band_change: band 2 gain is reached'),
          p.reach({'band': 2, 'param': 'g'}) is True)
    before = p.model()['tone']['readings']['bands'][1][1]
    p.operate({'band': 2, 'param': 'g'}, {'step': 1})
    check(p.tag('a_band_change: a step of band 2\'s gain moves it by one at the daemon'),
          poll(lambda: p.model()['tone']['readings']['bands'][1][1] == before + 1),
          [before, p.model()['tone']['readings']['bands'][1][1]])
    p.operate({'band': 2, 'param': 'g'}, {'step': -1})
    check(p.tag('a_band_change: and a step down brings it back'),
          poll(lambda: p.model()['tone']['readings']['bands'][1][1] == before),
          [before, p.model()['tone']['readings']['bands'][1][1]])
    check(p.tag('a_band_change: the theme shows the band table\'s words'),
          poll(lambda: p.shown({'band': 2, 'param': 'g'})
               == p.model()['tone']['bands']['rows'][1]['g']),
          [p.shown({'band': 2, 'param': 'g'}), p.model()['tone']['bands']['rows'][1]['g']])
    check(p.tag('a_preset_applied: Warm is reached'), p.reach({'preset': 'Warm'}) is True)
    p.operate({'preset': 'Warm'}, {'apply': True})
    check(p.tag('a_preset_applied: Warm is on at the daemon'),
          poll(lambda: p.model()['presets']['status']['name'] == 'Warm'),
          p.model()['presets']['status'])


def refused_next(p, path, body):
    """The device goes out of reach and the page, its stream closed, does not hear it: what the page
    writes next is sent and refused. The words the daemon refuses with, asked by writing `body` to
    `path` until two answers in a row say the same (the write that meets the cut says its own)."""
    p.d.drop()
    status, answer, words = None, {}, None
    for _ in range(60):
        before = words
        status, answer = p.d.post(p.name, path, body)
        words = answer.get('error') if status == 409 else None
        if words and words == before:
            break
        time.sleep(0.1)
    check(p.tag('a_refused_write: the daemon refuses the write with words'), words, [status, answer])
    return words


def refused_write(p):
    """The daemon refuses a write of the volume: the theme shows the daemon's own words and nothing
    changes. Another hand has moved the volume since the page last heard of it, so the page reads
    another level than it shows: the volume stays on the page and shows that level."""
    vol = p.model()['volume']
    check(p.tag('a_refused_write: the volume is reached'),
          p.reach({'control': 'volume'}) is True)
    p.b.page('__core.stream.close()')
    p.d.post(p.name, 'volume', {'raw': vol['raw'] - 3})
    check(p.tag('a_refused_write: another hand lowers the volume and the page does not hear it'),
          poll(lambda: p.model()['volume']['raw'] == vol['raw'] - 3)
          and p.b.page('__core.model.device().volume.raw') == vol['raw'],
          [vol['raw'], p.model()['volume']['raw'], p.b.page('__core.model.device().volume.raw')])
    words = refused_next(p, 'volume', {'raw': vol['raw'] - 4})
    vol = p.model()['volume']
    p.operate({'control': 'volume'}, {'step': -1})
    got = poll(lambda: words in p.state()['toasts'])
    check(p.tag('a_refused_write: the daemon\'s words are shown'), got, [words, p.state()])
    check(p.tag('a_refused_write: nothing changed'), p.model()['volume']['raw'] == vol['raw'],
          [vol['raw'], p.model()['volume']['raw']])
    check(p.tag('a_refused_write_keeps_the_volume: the page has read the level the device holds'),
          poll(lambda: p.b.page('__core.model.device().volume.raw') == vol['raw']),
          [vol['raw'], p.b.page('__core.model.device().volume.raw')])
    check(p.tag('a_refused_write_keeps_the_volume: the volume is still on the page and shows it'),
          p.reach({'control': 'volume'}) is True
          and poll(lambda: p.shown({'control': 'volume'}) == p.model()['volume']['text']),
          [p.shown({'control': 'volume'}), p.model()['volume']['text']])
    if p.theme == 'ember':
        check(p.tag('a_refused_write_keeps_the_volume: its section #part-volume is still there'),
              p.b.page("!!document.querySelector('#part-volume sv-knob')") is True)
        # a reading that has no volume any more, and one that has it again, draw the screen anew
        there = p.b.page("""(() => { const { model } = __core; const url = model.shown();
          const volume = model.part('volume'); const knob = () => !!document.querySelector('#part-volume sv-knob');
          const seen = []; for (const data of [null, volume]) { model.applyPart(url, 'volume', data); seen.push(knob()); }
          return seen; })()""")
        check(p.tag('a_refused_write_keeps_the_volume: a volume that goes leaves the page and one that comes back is drawn'),
              there == [False, True], there)


def refused_write_meters(p):
    """The daemon refuses a write to an amp whose meters have moved since the page last heard of them:
    every meter stays on the page."""
    def words():
        return p.b.page(f"[...document.querySelectorAll({json.dumps(METERS[p.theme])})]"
                        ".filter((e) => e.checkVisibility()).map((e) => e.textContent)")

    def held():
        return p.b.page('__core.model.device().meters.meters.map((m) => m.text)')
    # the amp is out of standby, so its meters read; its own switch stands beside them (Night drive
    # opens its sheet for it)
    p.d.post(p.name, 'controls/power', {'value': True})
    check(p.tag('a_refused_write_keeps_the_meters: the amp\'s switch is reached'),
          p.reach({'control': 'power_meters'}) is True)
    check(p.tag('a_refused_write_keeps_the_meters: the amp\'s two meters read'),
          poll(lambda: len(words()) == 2 and '\u2013' not in words(), 20.0), [words(), held()])
    p.b.page('__core.stream.close()')
    before = held()
    said = refused_next(p, 'controls/power_meters', {'value': True})
    p.operate({'control': 'power_meters'}, {'on': False})
    check(p.tag('a_refused_write_keeps_the_meters: the daemon\'s words are shown'),
          poll(lambda: said in p.state()['toasts']), [said, p.state()])
    check(p.tag('a_refused_write_keeps_the_meters: the page has read other meters than it showed'),
          poll(lambda: held() != before), [before, held()])
    time.sleep(0.3)
    check(p.tag('a_refused_write_keeps_the_meters: both are still on the page'), len(words()) == 2,
          [words(), held()])


def keep_down(b, what, secs, at=None):
    """Keep the mouse down at the point `at`, or the key `what` on the element with the focus, for `secs`
    seconds: a key repeats as the system's does, after 380 ms every 70."""
    repeats = 0 if what == 'mouse' else int((secs - 0.38) / 0.07)
    if browser == 'chromium':
        if what == 'mouse':
            mouse = {'x': at[0], 'y': at[1], 'button': 'left', 'clickCount': 1}
            b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': at[0], 'y': at[1]})
            b.send('Input.dispatchMouseEvent', {**mouse, 'type': 'mousePressed', 'buttons': 1})
            b.sleep(secs)
            b.send('Input.dispatchMouseEvent', {**mouse, 'type': 'mouseReleased'})
            return
        key, code, vk, text = common.KEYS[what]
        base = {'key': key, 'code': code, 'windowsVirtualKeyCode': vk, 'nativeVirtualKeyCode': vk}
        down = {**base, 'type': 'keyDown', 'text': text}
        b.send('Input.dispatchKeyEvent', down)
        b.sleep(0.38)
        for _ in range(repeats):
            b.sleep(0.07)
            b.send('Input.dispatchKeyEvent', {**down, 'autoRepeat': True})
        b.send('Input.dispatchKeyEvent', {**base, 'type': 'keyUp'})
        return
    pause = lambda ms: {'type': 'pause', 'duration': ms}
    if what == 'mouse':
        b._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(at[0]), 'y': int(at[1])},
            {'type': 'pointerDown', 'button': 0}, pause(int(secs * 1000)), {'type': 'pointerUp', 'button': 0}]}]})
        return
    down = {'type': 'keyDown', 'value': common.WD_KEYS[what]}
    acts = [down, pause(380)]
    for _ in range(repeats):
        acts += [pause(70), down]
    b._post('/actions', {'actions': [{'type': 'key', 'id': 'kb', 'actions': [*acts, {**down, 'type': 'keyUp'}]}]})


def held_plus(p):
    """A `+` kept down before a device that walks its volume: the volume goes on while it is held and ends
    within two steps of the release."""
    selector, steps_on = PLUS[p.theme]
    level = lambda: p.model()['volume']['raw']

    def stands():
        """The level once it has not moved for 3 s: the walk may rest for more than a second between
        two writes."""
        last, since = level(), time.time()
        while time.time() - since < 3.0:
            now = level()
            if now != last:
                last, since = now, time.time()
            time.sleep(0.03)
        return last
    p.reach({'control': 'volume'})
    check(p.tag('a_held_plus_keeps_pace: the page is told how long the device takes for a step'),
          p.b.page('__core.model.device().volume.walk_step_ms') == 300)
    for what in (['mouse'] if steps_on else []) + ['Enter']:
        first = stands()
        if what == 'mouse':
            keep_down(p.b, 'mouse', 2.4, common.center(p.b, selector))
        else:
            p.b.page(f'(() => {{ document.querySelector({json.dumps(selector)}).focus(); }})()')
            keep_down(p.b, 'Enter', 2.4)
        release = level()
        end = stands()
        check(p.tag(f'a_held_plus_keeps_pace: it goes on while {what} is held and ends within 2 steps of the release'),
              release - first >= 3 and 0 <= end - release <= 2, [first, release, end])
    # Space clicks as it is let go: one step however long it was held
    first = stands()
    p.b.page(f'(() => {{ document.querySelector({json.dumps(selector)}).focus(); }})()')
    keep_down(p.b, ' ', 1.0)
    check(p.tag('a_held_plus_keeps_pace: Space held is one step'), stands() == first + 1, [first, level()])


def resting_and_waking(p):
    want = p.model()['volume']['raw'] - 3
    p.b.page(HIDE)
    check(p.tag('resting_and_waking: the page rests'), poll(lambda: p.state()['resting'], 6.0),
          p.state())
    status, _ = p.d.post(p.name, 'volume', {'raw': want})
    check(p.tag('resting_and_waking: a change is made meanwhile'),
          status == 200 and poll(lambda: p.model()['volume']['raw'] == want), status)
    p.b.page(SHOW)
    woke = time.time()
    shown = poll(lambda: p.shown({'control': 'volume'}) == p.model()['volume']['text'], 2.0)
    check(p.tag('resting_and_waking: the change shows within 2 s of waking'), shown,
          [p.shown({'control': 'volume'}), p.model()['volume']['text'], time.time() - woke])
    check(p.tag('resting_and_waking: and the page is no longer resting'),
          poll(lambda: not p.state()['resting']) and not p.state()['waiting'], p.state())


def computer_pass(p):
    """The computer's side, through the driver only: every target of `computerTargetsOf` is reached
    (the switch first, then the side flipped to the computer so the rest can be), and a flip writes
    nothing."""
    targets = poll(lambda: p.b.page(COMPUTER_TARGETS))
    check(p.tag('the computer targets are listed (the switch, the volume, the tone)'),
          bool(targets) and targets[0] == {'computer': 'flip'} and len(targets) > 5, targets)
    posts = p.posts()
    p.operate({'computer': 'flip'}, {'side': 'computer'})
    time.sleep(0.4)
    check(p.tag('a flip posts nothing'), p.posts() == posts, p.posts())
    view = sorted(p.b.page("Object.keys(__core.computer.view(__core.model.page()) ?? {})"))
    check(p.tag('the computer\'s view has these members and no others'), view == CORE_VIEW, view)
    # the list is read again before each target: a remove or a preset changes what follows it
    done = []
    while True:
        target = next((t for t in p.b.page(COMPUTER_TARGETS) if t not in done), None)
        if target is None:
            break
        done.append(target)
        check(p.tag(f'computer {json.dumps(target)}: reached'), p.reach(target) is True)
        # a preset that two sides would play twice asks: the driver's answer here is No
        p.b.page("document.querySelector('.ask .ask-no')?.click() ?? null")
    p.operate({'computer': 'flip'}, {'side': 'dac'})
    check(p.tag('and flipping back posts nothing either'), p.posts() == posts, p.posts())


def menu_and_picker(p):
    b = p.b
    b.page('window.scrollTo(0, 0)')
    button = b.page(BUTTON)
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'one button'), button['count'] == 1, button)
    # a sheet of the theme's own that the driver left open owns the key: T opens nothing over it
    own = "document.querySelector('#theme [aria-modal=\"true\"]')"
    if b.page(f'!!{own}'):
        b.press('T')
        time.sleep(0.4)
        check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                    'under the theme\'s own sheet T opens nothing'),
              b.page(f"!document.getElementById('picker') && !!{own}") is True)
        b.page(f"(({own}.querySelector('button:not([disabled])') ?? {own}).focus(), 1)")
        b.press('Escape')
        check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                    'Escape closes that sheet'), poll(lambda: b.page(f'!{own}')))
    b.press('T')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'T opens the picker'), poll(lambda: b.page("!!document.getElementById('picker')")))
    b.press('Escape')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'Escape closes it'), poll(lambda: not b.page("!!document.getElementById('picker')")))
    # scrolled down, the button out of view (or pinned): T still opens the picker
    b.page('window.scrollTo(0, document.documentElement.scrollHeight)')
    time.sleep(0.3)
    away = b.page("(() => { const r = document.getElementById('fx-button').getBoundingClientRect();"
                  " return { y: scrollY, scrolls: document.documentElement.scrollHeight > innerHeight,"
                  " out: r.bottom <= 0 || r.top >= innerHeight,"
                  " pinned: Math.abs(r.top - 8) <= 1 }; })()")
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'the page is scrolled and the button is out of view, or pinned to the window'),
          (away['y'] > 0 or not away['scrolls']) and (away['out'] or away['pinned']), away)
    b.press('T')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'T opens the picker mid-page'),
          poll(lambda: b.page("!!document.getElementById('picker')")))
    b.press('Escape')
    poll(lambda: not b.page("!!document.getElementById('picker')"))
    b.page('window.scrollTo(0, 0)')
    # a theme that fills the screen asks for the fade: the button goes after 2 s, T still works
    b.page('__core.frame.fade(true)')
    faded = poll(lambda: b.page(BUTTON)['faded'], 5.0)
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'the button fades'), faded, b.page(BUTTON))
    b.press('T')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'T opens the picker with the button faded'),
          poll(lambda: b.page("!!document.getElementById('picker')")))
    b.press('Escape')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'and the key brought the button back'), not b.page(BUTTON)['faded'],
          b.page(BUTTON))
    b.page('__core.frame.fade(false)')
    check(p.tag('the_menu_button_is_present_and_t_opens_the_picker_also_after_a_fade: '
                'no page error'), errors(b) == [], errors(b)[:3])


def the_query(p, themes):
    """`?theme=` mounts the theme and its cookie keeps it for the page without the query."""
    b = p.b
    for theme in themes:
        b.goto(f'{p.d.url}?theme={theme}&effects=off', settle=1.0)
        mounted = b.page(BOOT)
        cookie = b.page('document.cookie')
        check(f'theme_query_switches_and_is_kept: ?theme={theme} mounts it and keeps '
              f'svolder_theme={theme}', mounted == theme and f'svolder_theme={theme}' in cookie,
              [mounted, cookie])
        b.goto(f'{p.d.url}?effects=off', settle=1.0)
        check(f'theme_query_switches_and_is_kept: the page without the query shows {theme}',
              b.page(BOOT) == theme and b.page('document.documentElement.dataset.theme') == theme)


def button_everywhere(b, d, theme):
    """The menu button on every kind of device, desktop and phone: shown, big enough, on top, in
    the window."""
    for size in ((1280, 900), (390, 844)):
        b.resize(*size)
        for name in ['Gungnir 2', 'Amp', 'Five', 'Mono', 'Loki Max']:
            url = name.replace(' ', '%20')
            b.page(f"__core.actions.showDevice('{url}').then("
                   "() => new Promise((r) => setTimeout(r, 700)))")
            # a person arrives at the top of the page (Ember's button sits in its header)
            b.page('window.scrollTo(0, 0)')
            # a person at the page has moved the pointer: a theme that fades the button (Void Garden) shows it again
            if theme == 'voidgarden':
                b.page("window.dispatchEvent(new PointerEvent('pointermove'))")
            time.sleep(0.2)
            got = b.page(BUTTON)
            check(f'{theme} / {name} / {size[0]} x {size[1]}: the menu button is shown, at least '
                  '24 px, on top and inside the window',
                  got['display'] != 'none' and got['visibility'] == 'visible'
                  and got['opacity'] == '1' and not got['faded'] and min(got['size']) >= 24
                  and got['top'] and got['inside'] and got['count'] == 1, got)
    b.resize(1280, 900)


def lost_and_back(theme):
    """The device goes out of reach and comes back: the theme shows the lost state, then the
    reading again."""
    b = make()
    daemon = common.Daemon('gungnir2-v2')
    try:
        b.goto(f'{daemon.url}?theme={theme}&effects=off', settle=1.0)
        b.page(BOOT)
        scene_ready(b, theme)
        time.sleep(0.5)
        p = Pass(b, daemon, theme)
        check(p.tag('the_device_lost_and_back: not lost to begin with'), not p.state()['lost'])
        before = p.link_words()
        daemon.drop()
        # the state is told in words beside the device's name (a mark alone, or a colour, is not enough)
        word = poll(lambda: (p.model().get('link') or {}).get('word') not in (None, 'connected')
                    and p.model()['link']['word'], 10.0)
        check(p.tag('the_link_state_is_in_words_beside_the_name: a device out of reach has words beside its '
                    'name that name its state (the model\'s link word)'),
              bool(word) and poll(lambda: word.lower() in (p.link_words() or '').lower(), 10.0)
              and word.lower() not in (before or '').lower(), [before, p.link_words(), word])
        check(p.tag('the_device_lost_and_back: the theme shows the device lost'),
              poll(lambda: p.state()['lost'], 10.0), p.state())
        daemon.restart()
        check(p.tag('the_device_lost_and_back: and not lost again when it is back'),
              poll(lambda: not p.state()['lost'], 30.0), p.state())
        check(p.tag('the_device_lost_and_back: the volume is shown again with the daemon\'s '
                    'words'), poll(lambda: p.shown({'control': 'volume'})
                                   == p.model()['volume']['text'], 10.0),
              [p.shown({'control': 'volume'}), p.model()['volume']['text']])
    finally:
        b.close()
        daemon.stop()


def guest_pass(theme):
    """A guest's operate sends nothing and says to sign in."""
    b = make()
    daemon = common.Daemon('gungnir2-v2', web='guest = "read"')
    began = time.time()
    try:
        b.goto(f'{daemon.url}?theme={theme}&effects=off', settle=1.0)
        b.page(BOOT)
        scene_ready(b, theme)
        time.sleep(0.5)
        p = Pass(b, daemon, theme)
        steps = [({'control': 'volume'}, {'step': 1}), ({'control': 'mute'}, {'on': True}),
                 ({'band': 2, 'param': 'g'}, {'step': 1}), ({'preset': 'Warm'}, {'apply': True}),
                 ({'mode': 'eq'}, {})]
        for target, change in steps:
            reached = p.reach(target)
            empty = poll(lambda: p.state()['toasts'] == [], 8.0)
            check(p.tag(f'guest {json.dumps(target)}: the toasts are empty before it'), empty,
                  p.state()['toasts'])
            if not empty:
                continue
            posts = p.posts()
            p.operate(target, change)
            said = poll(lambda: 'Sign in to change this' in p.state()['toasts'], 3.0)
            check(p.tag(f'guest {json.dumps(target)}: reached, operate sends no request and toasts '
                        '"Sign in to change this"'),
                  reached is True and said and p.posts() == posts, [reached, p.state(), posts,
                                                                    p.posts()])
        check(p.tag('guest: nothing changed at the daemon'),
              p.model()['volume']['muted'] is False)
        check(p.tag('the guest pass takes under 5 minutes'), time.time() - began < 300,
              time.time() - began)
    finally:
        b.close()
        daemon.stop()


def daemons_pass(theme):
    """The cases on a daemon of their own: a write it refuses, to a DAC and to an amp, and a `+` kept down
    before a device that walks its volume."""
    b = make()
    try:
        for profile, name, env, case in (
                ('gungnir2-v2', 'Gungnir 2', None, refused_write),
                ('aegir2', 'Amp', {'SVOLDER_FAKE_SIGNAL': '1'}, refused_write_meters),
                ('kara', 'Kara', {'SVOLDER_FAKE_WALK_MS': '300', 'SVOLDER_FAKE_DEAF_MS': '200',
                                  'SVOLDER_FAKE_QUIET_SAME': '1'}, held_plus)):
            daemon = common.Daemon(profile, name=name, env=env)
            try:
                b.goto(f'{daemon.url}?theme={theme}&effects=off', settle=1.0)
                b.page(BOOT)
                scene_ready(b, theme)
                time.sleep(0.5)
                case(Pass(b, daemon, theme, name))
            finally:
                daemon.stop()
    finally:
        b.close()


fleet = None
try:
    fleet = common.Daemon('gungnir2-v2', host='fake', fleet=FLEET, env={'SVOLDER_FAKE_SIGNAL': '1'})
    b = make()
    b.goto(f'{fleet.url}?effects=off', settle=1.0)
    b.page(BOOT)
    themes = [t for t in listed(b) if (not ONLY or t in ONLY)]
    check('WEB_CHECK_THEMES names only listed themes', ONLY <= set(listed(b)), sorted(ONLY - set(listed(b))))
    check('the page lists a theme', len(themes) > 0, themes)
    members = sorted(b.page('Object.keys(__core)'))
    check('the core has these members and no others', members == CORE, members)
    for name, expression in PAGE_KEYS.items():
        keys = sorted(b.page(expression))
        check(f'{name} has these members and no others', keys == EXPECTED_KEYS[name],
              sorted(set(keys) ^ set(EXPECTED_KEYS[name])))
    listed = b.page('__core.popups.listed().map((p) => [p.name, p.row.sees, p.stays === true])')
    check('the page lists Devices (everyone\'s, which stays through a device switch), Sound (a '
          'writer\'s), Scenes (a writer\'s, which stays), PipeWire config (everyone\'s), Device '
          'controls (everyone\'s, a theme opens it: no menu row) and Help, in that order',
          listed == [['devices', 'everyone', True], ['sound', 'writer', False],
                     ['scenes', 'writer', True], ['setup', 'everyone', False],
                     ['controls', 'everyone', False], ['help', 'everyone', False]], listed)
    check('core.words words a step of a level', b.page(
        "[__core.words.stepWords({ lo: 2, texts: ['a', 'b'] }, 3), __core.words.stepWords({ lo: 0 }, 7)]")
        == ['b', '7'])
    check('the point types and the graph viewBox are the core\'s constants',
          b.page("JSON.stringify([__core.eq.table.POINT_TYPES, __core.curve.VIEW_WIDTH,"
                 " __core.curve.VIEW_HEIGHT])") == '[["PK","LSC","HSC"],1000,260]')
    for theme in themes:
        began = time.time()
        start(b, fleet, theme)
        p = Pass(b, fleet, theme)
        check(p.tag('the theme has a test driver'),
              b.page("['reach', 'operate', 'shown', 'state'].every("
                     "(name) => typeof __driver[name] === 'function')") is True)
        volume_and_mute(p)
        tone(p)
        computer_pass(p)
        menu_and_picker(p)
        button_everywhere(b, fleet, theme)
        start(b, fleet, theme)
        resting_and_waking(Pass(b, fleet, theme))
        check(p.tag('no page error'), errors(b) == [], errors(b)[:3])
        lost_and_back(theme)
        daemons_pass(theme)
        guest_pass(theme)
        check(p.tag('the pass takes under 5 minutes'), time.time() - began < 300,
              time.time() - began)
    if themes:
        the_query(Pass(b, fleet, themes[0]), themes)
    b.close()
finally:
    if fleet:
        fleet.stop()
done(f'contract.py {browser}')
