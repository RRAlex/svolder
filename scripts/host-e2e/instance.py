#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""What the host end-to-end scripts (analyse.py, bits.py, tube.py) share of the PRIVATE instance:
the refusal to run outside it, the processes a run starts and ends, and the reads of its graph. Not
run by itself. `name` is the make target a refusal speaks for."""
import json
import os
import signal
import subprocess
import sys
import time

# `children`: every process this run started; `failed`: the checks that did not hold.
STATE = {'children': [], 'failed': []}


class Fail(Exception):
    pass


def say(line):
    print(line, flush=True)


def refuse(name, why):
    print('%s: refusing to run: %s' % (name, why), file=sys.stderr)
    sys.exit(2)


def private_env(name):
    run = os.environ.get('SVPW_RUN', '')
    want = {
        'XDG_RUNTIME_DIR': run, 'PIPEWIRE_RUNTIME_DIR': run, 'PIPEWIRE_REMOTE': 'svolder-e2e-0',
        'XDG_CONFIG_HOME': run + '/config', 'XDG_STATE_HOME': run + '/state',
        'XDG_DATA_HOME': run + '/data', 'XDG_CACHE_HOME': run + '/cache',
        'DBUS_SESSION_BUS_ADDRESS': 'unix:path=' + run + '/no-bus',
    }
    if not (run.startswith('/tmp/svolder/pw.') and len(run) == len('/tmp/svolder/pw.XXXXXX')):
        refuse(name, 'SVPW_RUN is not a private-pipewire.sh run directory (run through make %s)' % name)
    for k, v in want.items():
        if os.environ.get(k) != v:
            refuse(name, '%s is not the private instance\'s (%r)' % (k, os.environ.get(k)))
    return run


# ---- processes -----------------------------------------------------------------------------

def spawn(*argv, log=None):
    out = open(log, 'w') if log else subprocess.DEVNULL
    p = subprocess.Popen(list(argv), stdout=out, stderr=subprocess.STDOUT if log else subprocess.DEVNULL,
                         stdin=subprocess.DEVNULL, start_new_session=True)
    STATE['children'].append(p)
    return p


def stop(p, wait=5):
    """End a process this run started, by its pid (it leads its own session, so its group is ours)."""
    if p.poll() is None:
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except OSError:
            pass
        try:
            p.wait(wait)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
            p.wait(3)


def cleanup():
    for p in STATE['children']:
        stop(p)


def tool(*argv, timeout=15):
    return subprocess.run(list(argv), capture_output=True, text=True, timeout=timeout)


# ---- the graph -----------------------------------------------------------------------------

def dump():
    return json.loads(tool('pw-dump').stdout)


def node(name, d=None):
    for o in d if d is not None else dump():
        if o['type'].endswith('Node') and (o.get('info') or {}).get('props', {}).get('node.name') == name:
            return o
    return None


def wait_until(what, fn, deadline=15.0, every=0.1):
    t0 = time.monotonic()
    while time.monotonic() - t0 < deadline:
        v = fn()
        if v:
            return v
        time.sleep(every)
    raise Fail('timed out waiting for ' + what)
