# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""What the Void Garden browser checks share (run by itself only with `--self-test`): the engine chosen on the command line, the
cells (one engine at one tier: `none` has both 3D APIs off, `webgl2` is the stock browser, `webgpu` the
engine's WebGPU switches), the page hooks that record console warnings and errors, CSP violations and page
errors from the first script on, and the helpers that load the page and read the theme's driver. Counting,
`poll` and the last line come from tally.py.

The checks that drive the theme use `make`, `load`, `poll`, `logs` and `forget`. The checks that build
the layers themselves on the paper theme's page use `make_cell`, `poll_cases`, `saver`, `clean_log` and
`end_cell`."""
import base64
import json
import os
import sys
import time

import common
import tally
from tally import BOOT, check, poller

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'

# The page the layers' checks draw on themselves: another theme's, the picture's contrast away. A live picture's contrast
# follows the pictures before it, so a scene drawn twice would differ by what was drawn between, and it bends the light a
# layer adds. More words follow after a comma.
PAPER = '?theme=paper&vg-debug=contrast:off'

CHROMIUM_FLAGS = {
    'none': ['--disable-3d-apis'],
    'webgl2': [],
    'webgpu': ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
               '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader'],
}
FIREFOX_PREFS = {
    'none': ['user_pref("webgl.disabled", true);', 'user_pref("dom.webgpu.enabled", false);'],
    'webgl2': [],
    'webgpu': ['user_pref("dom.webgpu.enabled", true);'],
}

PAGE_HOOK = """window.__vg = { logs: [], csp: [] };
for (const k of ['warn', 'error']) { const o = console[k].bind(console);
  console[k] = (...a) => { window.__vg.logs.push(k + ': ' + a.map(String).join(' ').slice(0, 300)); o(...a); }; }
addEventListener('securitypolicyviolation', (e) => window.__vg.csp.push(e.violatedDirective + ' ' + e.blockedURI));
addEventListener('error', (e) => window.__vg.logs.push('error: ' + e.message));
addEventListener('unhandledrejection', (e) => window.__vg.logs.push('rejection: ' + e.reason));"""
# the same, and the theme's step events: counted, the last one kept
HOOK = PAGE_HOOK.replace('csp: [] };', 'csp: [], steps: 0 };') + """
(() => { const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (type === 'step' && this !== window && this !== document && !window.__vgSteps) {
      window.__vgSteps = this;
      add.call(this, 'step', (e) => { window.__vg.steps++; window.__vgLast = e.detail; });
    }
    return add.call(this, type, fn, opt); }; })();"""

# the page's own writes, recorded with the page's clock (ms)
REC = """(() => { if (window.__posts) return 1; window.__posts = []; const f = window.fetch;
  window.fetch = (...a) => { window.__posts.push([String(a[0]), String((a[1] || {}).body || ''), performance.now()]);
    return f(...a); }; return 1; })()"""

# every storage call throws: a private window, blocked site data
NO_STORAGE = """(() => { const no = () => { throw new DOMException('blocked', 'SecurityError'); };
  for (const k of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
    try { Storage.prototype[k] = no; } catch (e) {} } })();"""

# Void Garden keeps the Motion level under this key; Still draws once a second, so a case that
# is not about the scene's own cost does not spend the pool's CPU on software rendering
STILL = """try { if (localStorage.getItem('svolder.theme.voidgarden.motion') === null)
  localStorage.setItem('svolder.theme.voidgarden.motion', '"still"'); } catch (e) {}"""

# the page's visibility is a switch the check holds (the stream rests when it is hidden)
HIDE = """(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange')); })()"""
SHOW = """(() => { delete document.hidden; delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange')); })()"""
DRIVER = '__core.theme.driver'
DEVICE = 'Gungnir 2'
CHROMIUM_WEBGPU = CHROMIUM_FLAGS['webgpu']
FIREFOX_WEBGPU = FIREFOX_PREFS['webgpu']


# what the cases that build the layers on their own canvas start with, by the mark that stands for it
PAGE_JS = {
    '__IMPORTS__': (
        "  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;\n"
        "  const { createGpu } = await import(base + 'gpu.js');\n"
        "  const { createLayers } = await import(base + 'layers.js');\n"),
    '__GPU__': (
        "  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);\n"
        '  const gpu = await createGpu({ canvas }); gpu.size(W, H);\n'),
    '__GRAB__': (
        "  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };\n"),
    '__DIFF__': (
        '  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };\n'),
}

# the step count that has given up `WHAT` (and `VALUE` of it, when one is asked for), read from the budget's own ladder
# at the page's base scale (the rungs before the backdrop's do not depend on it): `driver.hold(n)` holds n steps spent
RUNG = """(async () => { const { ladderOf } = await import(new URL('assets/themes/voidgarden/budget.js', document.baseURI).href);
  const at = ladderOf(1).findIndex((s) => s.what === WHAT && (VALUE === null || s.value === VALUE)); return at < 0 ? -1 : at + 1; })()"""


def rung(b, what, value=None):
    """The ladder step (steps spent) at which the budget has given up `what`, by the rung's name, not its index."""
    got = b.page(RUNG.replace('WHAT', json.dumps(what)).replace('VALUE', json.dumps(value)))
    if not isinstance(got, int) or got < 1:
        raise RuntimeError(f'the budget ladder has no rung {what} {value}')
    return got


poll = poller(10.0)
START_S = 300.0  # seconds a page may take to its tier and its first drawings: the software renderer compiles every program of the scene before them
# the most a journey's camera moves in a 30th of a second: along the flight what the flight itself does at its top (84 units a second is 2.8,
# a kick shoves it on by 7 %, and over the tenth of a second it is read across the camera may be one step in six ahead of the clock: 3.5),
# which a journey starts from and slows down in its first second; across it, where a jump to another world's ground goes, what the journey adds
AHEAD = 3.6
ACROSS = 2.0


def longer(b, promise):
    """The value of `promise` (a script), started in one call and asked for in others: one call may take `common.CALL_S`, and dozens of frames drawn
    in software take longer."""
    b.page(f'(() => {{ window.__late = null; const end = (v) => {{ window.__late = v; }};'
           f' {promise}.then((value) => end({{ value }}), (e) => end({{ error: String(e?.stack ?? e) }})); return 1; }})()')
    late = poll(lambda: b.page('window.__late'), 900.0, 1.0)
    if not late or 'error' in late:
        raise RuntimeError(late['error'] if late else 'no answer in 900 s')
    return late['value']


def make(cell='none', size=(1280, 800), still=False, storage=True, reduced=False, touch=False, dpr=1):
    """A browser of the cell with the page hook (and, as asked, the Still pref, no storage, a screen of density `dpr`)."""
    if engine == 'chromium':
        b = common.Chromium(size=size, args=CHROMIUM_FLAGS[cell], reduced=reduced, touch=touch, dpr=dpr)
    else:
        b = common.Firefox(size=size, extra_prefs=FIREFOX_PREFS[cell], reduced=reduced, dpr=dpr)
    b.preload(HOOK + ('' if storage else NO_STORAGE) + (STILL if still and storage else ''))
    return b


def load(b, d, query='?theme=voidgarden', settle=1.0):
    b.goto(f'{d.url}{query}', settle=settle)
    return b.page(BOOT)


def forget(b, d):
    """This browser forgets its choice of theme and every preference (storage and cookie)."""
    b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
    b.page("""(() => { try { localStorage.clear(); } catch (e) {}
      document.cookie = 'svolder_theme=; Max-Age=0; Path=/'; return 1; })()""")


def page_logs(b):
    """What the page itself recorded: console warnings and errors, page errors and CSP violations."""
    return list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]


def logs(b):
    """Every console warning or error, CSP violation and page error since the page began."""
    found = page_logs(b)
    errs = b.errors if engine == 'chromium' else b.collect_errors()
    return found + [e for e in errs if 'favicon' not in e]


def posts(b, tail=''):
    """The page's writes whose address ends with `tail`: [url, body, ms]."""
    return [p for p in b.page('window.__posts') or [] if p[0].endswith(tail)]


def volume_hand(b):
    """What the hand did to the volume on this page so far, each gesture once: [gesture, ms]."""
    return common.volume_gestures(posts(b))


def click_el(b, selector):
    # a row low in a long menu is under the menu's own scroll: bring it into view first
    b.ev(f"(document.querySelector({json.dumps(selector)}).scrollIntoView({{ block: 'nearest' }}), 1)")
    x, y = common.center(b, selector)
    b.click(x, y)


def open_menu(b):
    click_el(b, '#fx-button')
    return poll(lambda: b.page("!!document.querySelector('[data-motion]')"), 3.0)


def close_menu(b):
    b.press('Escape')
    return poll(lambda: not b.page("!!document.querySelector('[data-motion]')"), 3.0)


def pref(b, name):
    """The theme's kept value of `name` (parsed), or None."""
    text = b.page(f"(() => {{ try {{ return localStorage.getItem('svolder.theme.voidgarden.{name}'); }} "
                  "catch (e) { return 'refused'; } })()")
    if text in (None, 'refused'):
        return text
    try:
        return json.loads(text)
    except ValueError:
        return text


def done(script):
    """Print the totals and exit 1 on a failure."""
    tally.done(script)


def page_js(js):
    """`js` with each mark of PAGE_JS replaced by its lines."""
    for mark, lines in PAGE_JS.items():
        js = js.replace(f'  {mark}\n', lines)
    return js


def make_cell(cell, size=(1280, 800), hook=PAGE_HOOK):
    """A browser of the cell (`webgl2` or `webgpu`) with the hook that records what the page logs."""
    if engine == 'chromium':
        b = common.Chromium(size=size, args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=size, extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(hook)
    return b


def poll_cases(b, js, tag, limit=1500.0, retry=True):
    """The value of the promise `js`, started in the page and asked for every second: a software
    renderer draws a frame in seconds, and one call of the page is cut off after
    `common.CALL_S`. A call that times out (a page busy in one long draw) is made again until `limit`: after an info line and a
    second's wait, or, with `retry='silent'`, at once and without a line."""
    def late(what):
        if retry != 'silent':
            print(f'info retry: {what} {tag} timed out, asking again', flush=True)

    try:
        b.page(f"(() => {{ window.__{tag}Done = null; window.__{tag}Err = null; ({js}).then((r) => {{ window.__{tag}Done = r; }}, "
               f"(e) => {{ window.__{tag}Err = String((e && e.stack) || e); }}); return 1; }})()")
    except TimeoutError:  # the page has the call and answers it after its draw: the cases are not started twice
        late('starting')
    end = time.time() + limit
    while time.time() < end:
        try:
            err = b.page(f'window.__{tag}Err')
            if err:
                raise RuntimeError(err)
            got = b.page(f'window.__{tag}Done')
            if got:
                return got
        except TimeoutError:
            late('asking the page for')
            if retry == 'silent':
                continue
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def saver(folder):
    """`save(name, data_url)`: the picture of the URL written to `folder` as name.png."""
    def save(name, data_url):
        os.makedirs(folder, exist_ok=True)
        with open(f'{folder}/{name}.png', 'wb') as f:
            f.write(base64.b64decode(data_url.split(',')[1]))
        print('still', f'{folder}/{name}.png')
    return save


def clean_log(b, cell, before=()):
    """The case every cell ends on: nothing warned or failed in the page, nor in the pages `before`."""
    found = [*before, *logs(b)]
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def end_cell(b, d):
    """The cell's browser and daemon ended, the page's storage cleared first."""
    try:
        b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
        b.page('localStorage.clear()')
    finally:
        b.close()
        d.stop()


if __name__ == '__main__' and '--self-test' in sys.argv:
    import contextlib
    import io

    class _Busy:
        """A page that answers after `silent` calls that ran out of time; `asked` is what it was asked."""
        def __init__(self, silent, done):
            self.silent, self.done, self.asked = silent, done, []

        def page(self, js):
            self.asked.append(js)
            if len(self.asked) <= self.silent:
                raise TimeoutError
            return self.done if js.endswith('Done') else None

    # a page busy in long draws is asked again, its cases started once; one that never answers ends at the limit
    time.sleep = lambda _: None
    page = _Busy(3, {'cases': 1})
    with contextlib.redirect_stdout(io.StringIO()) as said:
        assert poll_cases(page, 'CASES()', 'x') == {'cases': 1}
    assert said.getvalue().count('asking again') == 3, said.getvalue()
    assert sum('CASES()' in js for js in page.asked) == 1, page.asked
    try:
        poll_cases(_Busy(10 ** 9, None), 'CASES()', 'x', limit=0.05, retry='silent')
        raise AssertionError('a page that never answers gave its cases')
    except RuntimeError as e:
        assert 'did not finish' in str(e), e
    print('voidgarden_base.py self-test: ok')
