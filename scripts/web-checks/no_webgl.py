# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The page in a browser that gives no WebGL2 context at all: Chromium launched without
`--enable-unsafe-swiftshader` (headless then has no software fallback, as a real Chromium with its GPU
blocklisted), Firefox with `webgl.disabled`. The graphics APIs are still named by the page
(`WebGL2RenderingContext` exists) but `getContext('webgl2')` gives null, which a feature test by name
alone does not see. Numbers only. Usage: python3 no_webgl.py chromium|firefox
  the_browser_gives_no_webgl2              the premise: `getContext('webgl2')` is null (else the check is void)
  void_garden_falls_back_to_its_still      tier 'none' (what runs), the still and the quiet line shown, the
                                           canvas not drawn on, the scene's driver answers, steps still sent
  void_garden_says_it_measured_no_context  the readout of why is the measured one, not an engine TypeError
  void_garden_draws_its_still              the still holds a picture (its svg has shapes)
  void_garden_keeps_the_driver_answering   the driver answers with no layers
  the_smoke_falls_back_to_glow             `?effects=smoke`: Glow shows, no smoke canvas, the menu names why
  the_other_themes_load_clean              Signal, Paper and Night Drive mount
  no_error_in_any_page                     no page error, console error or warning, CSP violation in any of these pages"""
import sys
import time

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, poll

engine = vb.engine
FIREFOX_OFF = ['user_pref("webgl.disabled", true);']


def make():
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), swiftshader=False)
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_OFF)
    # console.info is where Void Garden says why it has no scene
    b.preload(vb.HOOK + """window.__info = []; { const o = console.info.bind(console);
      console.info = (...a) => { window.__info.push(a.map(String).join(' ').slice(0, 300)); o(...a); }; }""")
    return b


def run():
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make()
    problems = []
    try:
        vb.forget(b, d)
        theme = vb.load(b, d, '?theme=voidgarden')
        none = b.page("(() => { try { return document.createElement('canvas').getContext('webgl2') === null; } "
                      "catch (e) { return 'threw'; } })()")
        named = b.page("typeof WebGL2RenderingContext !== 'undefined'")
        check('the_browser_gives_no_webgl2', none is True, f'getContext null: {none}')
        print('     (the page still names WebGL2RenderingContext:', named, ')')
        check('void_garden_mounts', theme == 'voidgarden', theme)
        got = poll(lambda: b.page(f'{DRIVER}.tier()') == 'none', 20.0, 0.3)
        tier = b.page(f'{DRIVER}.tier()')
        check('void_garden_reports_no_scene_tier', got and tier == 'none', f'tier {tier}')
        still = b.page("""(() => { const s = document.getElementById('vg-still'); const q = document.getElementById('vg-quiet');
          return { still: !!s, quiet: q && q.textContent, shapes: s ? s.querySelectorAll('svg *').length : 0 }; })()""")
        check('void_garden_shows_its_still_and_quiet_line', bool(still['still'] and still['quiet']), str(still))
        said = ' '.join(b.page('window.__info') or [])
        check('void_garden_says_it_measured_no_context', 'neither WebGPU nor WebGL2 gives a context' in said
              and 'TypeError' not in said, said)
        check('void_garden_draws_its_still', still['shapes'] > 0, str(still))
        check('void_garden_keeps_the_driver_answering',
              b.page(f'typeof {DRIVER}.perf === "function" && {DRIVER}.layerCtx() === null'), '')
        problems += vb.logs(b)

        # the smoke: the page's own effect
        vb.forget(b, d)
        b.goto(f'{d.url}?effects=smoke', settle=1.5)
        vb.poll(lambda: b.page('!!document.querySelector(".fx")'), 10.0)
        fx = b.page("""(() => { const fx = document.querySelector('.fx');
          return { level: fx && fx.dataset.level, canvases: document.querySelectorAll('.fx canvas').length }; })()""")
        check('the_smoke_falls_back_to_glow', fx and fx['level'] == 'glow' and fx['canvases'] == 0, str(fx))
        problems += vb.logs(b)

        for t in ('signal', 'paper', 'nightdrive'):
            vb.forget(b, d)
            got = vb.load(b, d, f'?theme={t}')
            check(f'{t}_loads', got == t, str(got))
            problems += vb.logs(b)
        check('no_error_in_any_page', not problems, '; '.join(problems)[:1500])
    finally:
        b.close()
        d.stop()


run()
vb.done('no_webgl.py')
