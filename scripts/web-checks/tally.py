# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""What a browser check counts and says, the same in every one of them. Not run by itself.

  check(name, cond, detail='')   one case: prints `ok   NAME`, or `FAIL NAME DETAIL`, and counts it
  passed, fails                  the counts: a number and the names that failed. There is one count for
                                 each process, whichever module calls `check`. Read and change them as
                                 `tally.passed`: a `from tally import passed` keeps the 0 of the start.
  poller(secs, every=0.1)        makes a check's own `poll(read, secs, every)`, with these as what a call
                                 leaves out: it calls `read()` until the answer is truthy or `secs` are
                                 over, and returns the last answer
  BOOT                           JavaScript for `b.page(BOOT)`: waits until the theme is mounted, keeps
                                 the core as `window.__core` and answers the theme's id
  done(label, timed=True)        the last line of a check: prints `LABEL: N passed, N failed in N s`
                                 (without the time when not `timed`) and exits, with 1 when a case failed

A check whose cases are split by `--part` takes `check` from parts.py, which counts here too.

    from tally import BOOT, check, done, poller

    poll = poller(5.0)
    ...
    done(f'name.py {browser}')"""
import sys
import time

passed = 0
fails = []
_start = time.time()

BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


def poller(secs, every=0.1):
    def poll(read, secs=secs, every=every):
        got = read()
        end = time.time() + secs
        while not got and time.time() < end:
            time.sleep(every)
            got = read()
        return got
    return poll


def done(label, timed=True):
    took = f' in {time.time() - _start:.0f} s' if timed else ''
    print(f'{label}: {passed} passed, {len(fails)} failed{took}')
    sys.exit(1 if fails else 0)
