# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The burst measure of host-e2e's tube phase T5, alone (no PipeWire, no daemon) so burst_selftest.py can run it.

A steady tone's window peaks cannot show a burst smaller than the tone's own peak, so the measure fits the tone
(amplitude and phase) in each window and looks at what is left."""
import math

import numpy as np

FLOOR_DBC = -34.0   # a residual over this, against the tone, is a burst (the stage's colour is fitted out)
WIN_S = 0.0025     # the window: short, so a click is a large share of its energy
GAP_RUN = 16        # samples of exact silence that make a dropout, not a burst
FIT_HARMONICS = 5   # the tone and its harmonics H2..H5 are fitted out in each window


def residual_dbc(x, rate, hz, win_s=WIN_S):
    """Per window of `win_s`: the RMS of what is left after the best fit of the tone at `hz` and its harmonics
    up to H5 (a sine and a cosine each), in dB under the tone's own RMS (dBc), and whether the window touches a
    dropout (a run of exact zeros)."""
    x = np.asarray(x, dtype=np.float64)
    n = int(win_s * rate)
    m = len(x) // n
    t = np.arange(n) / rate
    cols = []
    for h in range(1, FIT_HARMONICS + 1):
        cols += [np.sin(2 * np.pi * h * hz * t), np.cos(2 * np.pi * h * hz * t)]
    basis = np.stack(cols, axis=1)
    pinv = np.linalg.pinv(basis)
    seg = x[:m * n].reshape(m, n)
    coef = seg @ pinv.T
    res = seg - coef @ basis.T
    tone_rms = max(float(np.sqrt(np.mean(np.sum(coef[:, :2] ** 2, axis=1) / 2))), 1e-9)
    db = 20 * np.log10(np.maximum(np.sqrt(np.mean(res ** 2, axis=1)), 1e-12) / tone_rms)
    z = np.abs(seg) < 1e-7
    run = np.zeros(m, dtype=bool)
    for k in range(m):
        d = np.diff(np.concatenate(([0], z[k].astype(np.int8), [0])))
        s, e = np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]
        run[k] = bool(len(s)) and bool((e - s).max() >= GAP_RUN)
    gap = run.copy()
    gap[1:] |= run[:-1]
    gap[:-1] |= run[1:]
    return db, gap


def burst_over_db(x, rate, hz):
    """The loudest window's residual in dBc, the limit it is held to (FLOOR_DBC), and the window's start in
    seconds. Windows next to a dropout are skipped."""
    db, gap = residual_dbc(x, rate, hz)
    ok = np.where(gap, -300.0, db)
    i = int(np.argmax(ok))
    return float(ok[i]), FLOOR_DBC, i * WIN_S


HOLE_RUN = 64       # samples of exact zeros that make a hole in a capture of a tone


def capture_hole(chans, rate, spans):
    """The first hole in a capture of a steady tone, or None: a run of HOLE_RUN or more exact zeros in any
    channel, inside any of `spans` ((start, stop) in samples; stop None = to the end), after that channel's
    first sound. `chans` is ((name, samples), ...). Returned as 'L hole of 2048 samples at sample 59392 (1.237 s)'."""
    for name, x in chans:
        x = np.asarray(x)
        nz = np.flatnonzero(np.abs(x) > 1e-6)
        if not len(nz):
            return '%s silent' % name
        for lo, hi in spans:
            lo = max(lo if lo >= 0 else len(x) + lo, int(nz[0]))
            hi = len(x) if hi is None else (hi if hi >= 0 else len(x) + hi)
            z = (x[lo:hi] == 0).astype(np.int8)
            d = np.diff(np.concatenate(([0], z, [0])))
            s, e = np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]
            long_ = np.flatnonzero(e - s >= HOLE_RUN)
            if len(long_):
                k = long_[0]
                at = lo + int(s[k])
                return '%s hole of %d samples at sample %d (%.3f s)' % (name, int(e[k] - s[k]), at, at / rate)
    return None
