# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Checks burst.py alone (no PipeWire, no daemon): python3 -I scripts/host-e2e/burst_selftest.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import burst  # noqa: E402

RATE = 48000
HZ = 997.0


def tone(seconds=4, on_h2_db=None):
    """The 997 Hz tone at -12 dBFS. With `on_h2_db` the stage's colour is on for the first 0.5 s (H2 at that level,
    H3 8 dB under it, H4 and H5 12 and 18 dB under) and fades out over 20 ms, like the stage turning off."""
    n = np.arange(RATE * seconds)
    x = 10 ** (-12 / 20) * np.sin(2 * np.pi * HZ * n / RATE)
    if on_h2_db is not None:
        k = RATE // 2
        env = np.ones(k)
        f = RATE // 50
        env[-f:] = np.linspace(1.0, 0.0, f)
        for h, off in ((2, 0.0), (3, -8.0), (4, -12.0), (5, -18.0)):
            x[:k] += env * 10 ** ((-12 + on_h2_db + off) / 20) * np.sin(2 * np.pi * h * HZ * n[:k] / RATE + 0.7 * h)
    return x


def verdict(x):
    worst, limit, at = burst.burst_over_db(x, RATE, HZ)
    return worst <= limit, worst, limit, at


def main():
    for name, x in (('a clean tone', tone()), ('the stage on, then off', tone(on_h2_db=-35.5)),
                    ('the stage on at H2 -30 dBc, then off', tone(on_h2_db=-30.0))):
        ok, worst, limit, _ = verdict(x)
        assert ok, '%s must pass (%.1f dBc over a limit of %.1f)' % (name, worst, limit)
    # Bursts under the tone's own peak, at real levels: the whole-run peak line cannot see them, and
    # the stage's colour (fitted out per window) does not hide them.
    cross = int(round(2077 * RATE / (2 * HZ)))   # the tone's zero crossing
    cases = (
        ('a 12-sample burst at -20 dBFS', 12, -20.0),
        ('a 4-sample burst at -20 dBFS', 4, -20.0),
        ('a 1-sample click at -14 dBFS', 1, -14.0),
    )
    for name, length, dbfs in cases:
        i = cross - length // 2
        spiked = tone(on_h2_db=-35.5)
        spiked[i:i + length] += 10 ** (dbfs / 20) * np.sin(2 * np.pi * 3100.0 * (np.arange(length) + 1) / RATE)
        assert np.abs(spiked).max() <= np.abs(tone(on_h2_db=-35.5)).max() * 1.001, 'the burst must stay under the signal\'s own peak'
        ok, worst, limit, at = verdict(spiked)
        assert worst > limit + 3.0, '%s must be seen with 3 dB to spare (%.1f dBc, limit %.1f)' % (name, worst, limit)
        assert not ok and abs(at - i / RATE) < 0.02, '%s must be seen (%.1f dBc, limit %.1f, at %.2f s)' % (name, worst, limit, at)
    # a dropout (the stream restarting) is not a burst; neither are the windows next to it that hold
    # only a few of its zeros (a run that straddles a window edge)
    for name, a, b in (('a dropout', 100000, 102000), ('a dropout ending 10 samples into a window', 480 * 208 - 1000, 480 * 210 + 10),
                       ('a dropout starting 10 samples before a window edge', 480 * 209 - 10, 480 * 212)):
        gap = tone(on_h2_db=-35.5)
        gap[a:b] = 0
        ok, worst, limit, _ = verdict(gap)
        assert ok, '%s is not a burst (%.1f dBc over a limit of %.1f)' % (name, worst, limit)
    # holes in a capture: found with their place, none in a clean tone or before the first sound
    clean = tone()
    assert burst.capture_hole((('L', clean), ('R', clean)), RATE, [(0, None)]) is None
    lead = clean.copy()
    lead[:2048] = 0
    assert burst.capture_hole((('L', lead), ('R', lead)), RATE, [(0, None)]) is None, 'zeros before the first sound are no hole'
    holed = clean.copy()
    holed[59392:59392 + 2048] = 0
    said = burst.capture_hole((('L', clean), ('R', holed)), RATE, [(0, None)])
    assert said == 'R hole of 2048 samples at sample 59392 (1.237 s)', said
    assert burst.capture_hole((('R', holed),), RATE, [(int(1.5 * RATE), None)]) is None, 'a hole outside the spans is not read'
    assert burst.capture_hole((('R', holed),), RATE, [(0, -100000)]) is not None
    assert burst.capture_hole((('R', holed),), RATE, [(0, 59000)]) is None, 'a hole after a span\'s stop is not read'
    assert burst.capture_hole((('R', holed),), RATE, [(0, 60000)]) is not None, 'a hole inside a span is read'
    print('burst_selftest: ok')


main()
