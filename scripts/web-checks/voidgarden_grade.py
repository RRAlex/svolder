# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The brightness of Void Garden's moods and atmospheres in a browser: the mean luminance (0 to 255) of a still of each sky
mood (`sky:<mood>`, no atmosphere) and of each atmosphere (`atmo:<name>`, over the golden hour, the brightest start mood),
over three seeds and five moments of the flight (one moment is one camera shot, and the shot decides how much sky is seen).
A cell is one engine at one tier; every cell is the software renderer.
  light_scenes_stay_near_the_night  the brightest mood or atmosphere is no brighter than CEILING (8) times the night moods' median
                                    (the median plus 25 % is printed beside it: a lit day reads brighter than a night; a page that does not start fails the check)
With VG_GRADE_OUT=<file> the table is written there as JSON (the numbers before and after a grade change).
Usage: python3 voidgarden_grade.py chromium|firefox [webgl2,webgpu] (both tiers by default)"""
import json
import os
import statistics
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
OUT = os.environ.get('VG_GRADE_OUT')
SEEDS = [7, 11, 23]
TIMES = [8, 20, 33, 41, 60]  # seconds into the flight
MOODS = ['dusk', 'golden-hour', 'night', 'storm', 'dawn', 'overcast', 'aurora', 'eclipse', 'nebula', 'neon-haze', 'double-sun',
         'blood-moon']
CEILING = 8.0
NIGHT = ['night', 'aurora', 'eclipse', 'nebula', 'blood-moon']
ATMOS = ['storm', 'snow', 'ash:dim', 'ash:light', 'neonrain', 'noir', 'blacklight', 'sandstorm']  # ash runs both looks (ash random, half 0.45.4 light, user 12-17)
ASH_LIGHT_OLD = 47.0  # 0.45.4's own ash luma at the same seeds and moments, which the light look restores
ASH_LIGHT_WITHIN = 0.10
ONE = f"""(async (seed, t) => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60); const f = await d.frame(seed, t); return f.luma; }})"""


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    def tier_now():
        try:
            return b.page(f'{DRIVER}.tier()')
        except RuntimeError:
            return None
    tier = poll(tier_now, 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 90.0)


def lumas(b, d, words, cell):
    if not start(b, d, words, cell):
        return None
    got = []
    for seed in SEEDS:
        for t in TIMES:
            got.append(b.page(ONE + f'({seed}, {t})'))
    return statistics.mean(got)


def light_scenes_stay_near_the_night(b, d, cell):
    table = {'mood': {}, 'atmo': {}}
    for m in MOODS:
        table['mood'][m] = lumas(b, d, f'sky:{m},atmo:none', cell)
    for a in ATMOS:
        table['atmo'][a] = lumas(b, d, f'sky:golden-hour,atmo:{a.split(":")[0]}' + (f',ash:{a.split(":")[1]}' if ':' in a else ''), cell)
    failed = [k for kind in table.values() for k, v in kind.items() if v is None]
    if failed:
        check(f'[{cell}] light_scenes_stay_near_the_night: every page starts (did not start: {", ".join(failed)})', False, table)
        return
    night = statistics.median(table['mood'][m] for m in NIGHT)
    target = night * 1.25
    ceiling = night * CEILING
    # the ceiling holds the dim look; the light look is judged against 0.45.4's own ash
    top = max(list(table['mood'].items()) + [kv for kv in table['atmo'].items() if kv[0] != 'ash:light'], key=lambda kv: kv[1])
    print(f'info [{cell}] luminance table: {json.dumps(table)}; night median {night:.2f}, target (+25 %) {target:.2f}, ceiling {ceiling:.2f}, brightest {top}')
    if OUT:
        with open(OUT, 'w') as f:
            json.dump({'cell': cell, 'night_median': night, 'ceiling': ceiling, 'table': table}, f, indent=1)
    check(f'[{cell}] light_scenes_stay_near_the_night: the brightest ({top[0]} {top[1]:.1f}) is within {CEILING:g} x the night median {night:.1f}',
          top[1] <= ceiling, table)
    light = table['atmo']['ash:light']
    check(f'[{cell}] light_scenes_stay_near_the_night: ash light ({light:.1f}) is 0.45.4\'s own ash ({ASH_LIGHT_OLD}) within {ASH_LIGHT_WITHIN:.0%}',
          abs(light - ASH_LIGHT_OLD) <= ASH_LIGHT_OLD * ASH_LIGHT_WITHIN, table)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        light_scenes_stay_near_the_night(b, d, cell)
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_grade.py')
