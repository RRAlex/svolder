#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""host-e2e phases T1 to T5: the tube stage in the computer EQ's chain, on a PRIVATE PipeWire.

Run by run.sh inside the environment private-pipewire.sh prints (it refuses, exit 2, without it); it
starts the repo-built svolderd against that instance, drives the stage through the `svolder host tube`
command line and records what the private null sink emits after the chain, as float32 (a recorder
linked by hand to the sink's monitor, as analyse.py does). The numbers the recordings are held to come
from `target/debug/examples/tube_expect`, the DSP crate's own stage run offline (the oracle), and from
what the chain's own nodes hold.

  T1  the stage loaded and off passes the EQ's sound bit for bit, L samples late
  T2  on: H2 to H5 of a 997 Hz tone match the oracle within 0.5 dB, every voicing at Amount 0
  T3  a plugin that cannot load: the chain falls back, the EQ still plays, the view says why; once with the
      daemon's child manager and once under systemd (a transient unit of the user manager, see systemctl-shim.sh)
  T4  a knob stream (an `amount` change every 50 ms for 10 s) keeps the stream: no xrun (counted at the private
      PipeWire's log level 3), no gap, the changes reach the node during the stream
  T5  a rate change while on: the stage comes back off with its settings, the plugin file stays, no
      burst; at 768 kHz a loaded node passes the sound through bit for bit

T0 (the sandboxed load) is tube-load.sh, run by run.sh. HOST_E2E_TUBE_PLUGIN=<file> (a proof that a
phase fails on a broken plugin, set for that proof only) makes the daemon load that file instead of the
embedded plugin through the whole run (scripts/host-e2e/fault-shim.c builds such plugins). Prints one line per measurement and `host-e2e-tube: PASS`.
"""
import json
import math
import os
import struct
import subprocess
import sys
import threading
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python -I leaves the script's directory out
from burst import burst_over_db, capture_hole  # noqa: E402
import analyse as A  # noqa: E402  (its helpers: the daemon's socket, the recorder, the graph reads)

RUN = A.RUN
REPO = A.REPO
Fail = A.Fail
check = A.check
say = A.say
CHAIN = A.CHAIN
SINK = A.SINK
ORACLE = os.path.join(REPO, 'target/debug/examples/tube_expect')
SVOLDER = os.path.join(REPO, 'target/debug/svolder')
RATE = 48000
QUANTUM = 256
TONE_HZ = 997.0
TONE_DBFS = -12.0
H_TOL_DB = 0.5          # a harmonic against the oracle
H_FLOOR_DBFS = -120.0   # an oracle component under this one is only held under H_QUIET_DBFS
H_QUIET_DBFS = -110.0
WORK = RUN + '/tube'
VOICINGS = ('otl', 'hybrid', 'set', 'push-pull')
PROOF_PLUGIN = os.environ.get('HOST_E2E_TUBE_PLUGIN')
SHIM = os.path.join(HERE, 'systemctl-shim.sh')
S = {'silence': []}
BUS = RUN + '/tube-bus'
SOCK = RUN + '/tube.sock'
XDG_ROOT = ['tube-xdg']   # the folder of RUN the daemon and the command line keep their state in
ONLY = os.environ.get('HOST_E2E_TUBE_ONLY', '')  # a dev run of some phases, e.g. 15 (3c, 3s: one manager of T3): never a pass


# ---- signals -----------------------------------------------------------------------------------

def stereo_raw(path, left, right):
    out = np.empty(2 * len(left), '<f4')
    out[0::2] = left
    out[1::2] = right
    out.tofile(path)


def noise_pair(rate, frames, tail):
    """Seeded uniform noise per channel (no zero sample), then `tail` frames of silence."""
    rng = np.random.default_rng(20261209 + rate)
    left = ((rng.random(frames) - 0.5) * 0.5).astype('<f4')
    right = ((rng.random(frames) - 0.5) * 0.5).astype('<f4')
    left[left == 0] = 1e-3
    right[right == 0] = 1e-3
    z = np.zeros(tail, '<f4')
    return np.concatenate([left, z]), np.concatenate([right, z])


def tone_file(path, rate, seconds):
    """The 997 Hz tone at -12 dBFS, periodic over `rate` samples, as interleaved float32 stereo."""
    n = np.arange(rate)
    one = (10 ** (TONE_DBFS / 20) * np.sin(2 * np.pi * TONE_HZ * n / rate)).astype('<f4')
    x = np.tile(one, seconds)
    stereo_raw(path, x, x)
    return x


def ensure_tone():
    path = WORK + '/tone-48000.f32'
    if not os.path.exists(path):
        tone_file(path, RATE, 40)
    return path


def read_f32(path):
    """The float32 samples of a recorder's WAV: (left, right)."""
    b = open(path, 'rb').read()
    pos, fmt = 12, None
    while pos + 8 <= len(b):
        cid, size = b[pos:pos + 4], struct.unpack('<I', b[pos + 4:pos + 8])[0]
        if cid == b'fmt ':
            fmt = struct.unpack('<HHIIHH', b[pos + 8:pos + 24])
        if cid == b'data':
            body = b[pos + 8:]
            break
        pos += 8 + size + (size & 1)
    else:
        raise Fail('no data in the recording ' + path)
    if fmt is None or fmt[0] != 3 or fmt[5] != 32:
        raise Fail('the recording is not float32 (%s)' % (fmt,))
    x = np.frombuffer(body[:len(body) // 8 * 8], '<f4').reshape(-1, 2)
    return x[:, 0].copy(), x[:, 1].copy()


# ---- players and the recorder ------------------------------------------------------------------

def play(path, name, rate=RATE):
    p = A.spawn('pw-cat', '-p', '--raw', '--rate', str(rate), '--channels', '2', '--format', 'f32',
                '--properties', 'node.name=' + name, path)
    A.wait_until('the player ' + name, lambda: A.node(name), 10)
    return p


def silence_on():
    """A stream of silence that keeps the chain a stream plays through (a chain nothing plays through is
    removed); sums with another stream to exactly that stream. Started anew before its file ends."""
    now = time.monotonic()
    if S['silence'] and now - S['silence'][-1][1] < 60:
        return
    path = WORK + '/silence.f32'
    if not os.path.exists(path):
        np.zeros(2 * RATE * 90, '<f4').tofile(path)
    old = list(S['silence'])
    name = 'svsil%d' % len(old)
    S['silence'] = [(play(path, name), now)]
    for p, _ in old:
        A.stop(p)


class Rec32:
    """A float32 recorder of the sink's monitor (after the chain), until `finish`."""
    count = 0

    def __init__(self, rate=RATE):
        Rec32.count += 1
        self.name = 'svt32rec%d' % Rec32.count
        self.path = '%s/rec-tube%d.wav' % (RUN, Rec32.count)
        self.p = A.spawn('pw-record', '--rate', str(rate), '--channels', '2', '--format', 'f32',
                         '-P', 'node.autoconnect=false node.name=' + self.name, self.path)
        A.wait_until('the recorder\'s ports', lambda: self.name + ':input_FL' in A.tool('pw-link', '-i').stdout, 8)
        for c in ('FL', 'FR'):
            r = A.tool('pw-link', '%s:monitor_%s' % (SINK, c), '%s:input_%s' % (self.name, c))
            if r.returncode != 0:
                raise Fail('could not link the recorder: ' + r.stderr)

    def finish(self):
        A.stop(self.p)
        return read_f32(self.path)


# ---- the daemon, its command line, the chain's own words ---------------------------------------

def daemon_env(extra=None):
    env = {k: v for k, v in os.environ.items() if k in A.KEEP_ENV}
    env.update(SVOLDER_HOST_EQ_MANAGER='child', SVOLDER_SYSTEMCTL='/bin/false', SVOLDER_TRANSPORT='fake',
               SVOLDER_SOCKET=SOCK, DBUS_SESSION_BUS_ADDRESS='unix:path=' + BUS,
               SVOLDER_SPEAKERS_URL='http://127.0.0.1:9/', SVOLDER_AUTOEQ_URL='http://127.0.0.1:9/')
    # Its own state, config and data: what these phases set (a crossfeed level, the tube's settings)
    # must not be what the phases after them start from.
    for var, sub in (('XDG_STATE_HOME', 'state'), ('XDG_CONFIG_HOME', 'config'), ('XDG_DATA_HOME', 'data'),
                     ('XDG_CACHE_HOME', 'cache')):
        env[var] = '%s/%s/%s' % (RUN, XDG_ROOT[0], sub)
        os.makedirs(env[var], exist_ok=True)
    env.update(extra or {})
    return env


def start_bus():
    bus = BUS
    with open(RUN + '/tube-bus.conf', 'w') as conf:
        conf.write('<busconfig><type>session</type><listen>unix:path=%s</listen><auth>EXTERNAL</auth>'
                   '<policy context="default"><allow send_destination="*" eavesdrop="true"/>'
                   '<allow eavesdrop="true"/><allow own="*"/></policy></busconfig>' % bus)
    A.spawn('dbus-daemon', '--config-file=' + RUN + '/tube-bus.conf', '--nofork')
    A.wait_until('the daemon\'s own bus', lambda: os.path.exists(bus), 10)


def start_daemon(extra=None, tag=''):
    sock = SOCK
    out = open('%s/tube-daemon%s.log' % (RUN, tag), 'w')
    p = subprocess.Popen([os.path.join(REPO, 'target/debug/svolderd'), '--socket', sock], env=daemon_env(extra),
                         stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)
    A.STATE['children'].append(p)
    c = A.wait_until('a connection', lambda: A._try_conn(sock) if p.poll() is None else Fail('the daemon ended'), 15)
    if isinstance(c, Fail):
        raise c
    return p, c


def stop_daemon(p, conn, chain_ends=True):
    try:
        conn.ask({'cmd': 'stop'})
    except Fail:
        pass
    conn.close()
    try:
        p.wait(15)
    except subprocess.TimeoutExpired:
        raise Fail('the daemon did not end after stop')
    if chain_ends:
        A.wait_until('the chain to end', lambda: A.node(CHAIN) is None and not A._private_pids('host-eq.conf'), 15)


def cli_env():
    env = daemon_env()
    env.update(SVOLDER_NO_START='1', SVOLDER_TRANSPORT='daemon')
    return env


def svolder(*words, ok=True):
    env = cli_env()
    r = subprocess.run([SVOLDER] + list(words), env=env, capture_output=True, text=True, timeout=30)
    if ok and r.returncode != 0:
        raise Fail('svolder %s exited %d: %s' % (' '.join(words), r.returncode, (r.stderr or r.stdout).strip()))
    return r


def tube_cmd(*words):
    return svolder('host', 'tube', *words)


def view(conn):
    return conn.view()['eq']


def tview(conn):
    return view(conn)['tube']


def tube_ports():
    """The tube node's control ports as the chain holds them: {name without `tube:`: value}."""
    return {k[5:]: v for k, v in A.chain_params().items() if k.startswith('tube:')}


def process_latency():
    """The samples of latency PipeWire reports for the chain's node (its ProcessLatency, which the plugin's
    `latency` port sets); None without a chain node."""
    nodes = A.chain_nodes()
    if not nodes:
        return None
    entries = (nodes[0]['info'].get('params') or {}).get('ProcessLatency') or []
    return entries[0].get('rate', 0) if entries else 0


def wait_node_on(value, deadline=15.0):
    """Until the chain's tube node holds `on` as `value`; the words of a failure carry what it holds."""
    def held():
        ports = tube_ports()
        return bool(ports) and float(ports.get('on', -1)) == value
    if not A.settles(held, deadline):
        ports = tube_ports()
        raise Fail('the chain\'s tube node does not hold on = %s: %s' % (value, ('on = %r' % ports.get('on')) if ports else
                   'no tube node in the graph (chain nodes %s)' % [o['id'] for o in A.chain_nodes()]))


def wait_tube(conn, what, fn, deadline=15.0):
    return A.wait_until(what, lambda: fn(tview(conn)), deadline)


def plugin_files():
    d = RUN + '/tube-xdg/state/svolder/plugins'
    return sorted(f for f in os.listdir(d) if f.startswith('svolder-tube-')) if os.path.isdir(d) else []


def xrun_count():
    """The xrun lines in every log of this run's PipeWire and chain (they only grow). PipeWire writes them at
    log level 3 (a graph xrun, a late client), so a caller raises the level first (see `log_level`)."""
    n = 0
    for f in os.listdir(RUN):
        if f.endswith('.log'):
            try:
                n += sum(1 for line in open(os.path.join(RUN, f), errors='replace') if 'xrun' in line.lower())
            except OSError:
                pass
    return n


def force(what, value):
    r = A.tool('pw-metadata', '-n', 'settings', '0', what, str(value))
    check(r.returncode == 0, '%s %s set on the private instance' % (what, value))


def oracle(rate, on, offset, settings, src, dst):
    """The stage run offline: the input file through it, the output in `dst`; what it prints: {latency, frames,
    ports} (the control values it ran with)."""
    path = WORK + '/settings.json'
    json.dump(settings, open(path, 'w'))
    r = subprocess.run([ORACLE, str(rate), '1' if on else '0', repr(float(offset)), path, src, dst],
                       capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        raise Fail('tube_expect failed: ' + r.stderr.strip())
    return json.loads(r.stdout)


def raw_stereo(path):
    x = np.fromfile(path, '<f4').reshape(-1, 2)
    return x[:, 0].copy(), x[:, 1].copy()


def first_sound(x):
    nz = np.flatnonzero(np.abs(x) > 1e-6)   # not the denormal dust a broken stage can leave in the silence
    if not len(nz):
        raise Fail('the recording is silent')
    return int(nz[0])


def same_bits(a, b):
    """The index of the first sample whose bits differ, or None."""
    n = min(len(a), len(b))
    bad = np.flatnonzero(a[:n].view('<u4') != b[:n].view('<u4'))
    return int(bad[0]) if len(bad) else None


def explain(got, want):
    """Where two float arrays differ, in a few words: how many samples, the gain between them, the largest error."""
    n = min(len(got), len(want))
    g, w = got[:n].astype(np.float64), want[:n].astype(np.float64)
    big = np.abs(w) > 1e-3
    ratio = float(np.median(g[big] / w[big])) if big.any() else float('nan')
    bad = np.flatnonzero(got[:n].view('<u4') != want[:n].view('<u4'))
    where = ' (first %d, last %d)' % (bad[0], bad[-1]) if len(bad) else ''
    return '%d of %d differ%s, median gain %.9f, largest error %.3g' % (len(bad), n, where, ratio, float(np.abs(g - w).max()))


def noise_capture(rate=RATE):
    """Play one noise burst through whatever is loaded; returns (the input pair, the captured pair)."""
    left, right = noise_pair(rate, 2 * rate, rate // 2)
    path = '%s/noise-%d.f32' % (WORK, rate)
    stereo_raw(path, left, right)
    silence_on()
    rec = Rec32(rate)
    time.sleep(0.4)
    p = play(path, 'svnoise', rate)
    A.wait_until('the noise to end', lambda: p.poll() is not None, 20)
    time.sleep(0.6)
    cl, cr = rec.finish()
    A.wait_until('the noise stream to leave', lambda: not A.node('svnoise'), 5)
    return (left, right), (cl, cr)


def capture_fault(got, want, period, rate):
    """What a capture that is not the expected sound shows of a fault of the capture itself, or None. `got` is the
    capture from where the sound starts, `want` the expected sound. A hole: the noise has no zero sample, so an
    exact zero where `want` is not zero is a client that was late and left a gap. A short capture. Dropped frames:
    exact up to a point and exact again a whole number of periods later."""
    n = len(want)
    if len(got) < n:
        return 'short: %d of %d samples' % (len(got), n)
    seg = got[:n]
    zeros = np.flatnonzero((seg == 0) & (want != 0))
    if len(zeros):
        run = 1
        while run < len(zeros) and zeros[run] == zeros[0] + run:
            run += 1
        return 'hole of %d samples at sample %d (%.3f s)' % (run, zeros[0], zeros[0] / rate)
    bad = same_bits(seg, want)
    if bad is not None:
        for k in range(1, 9):
            lo = bad + k * period
            if lo + 4 * period <= len(got) and bad + 4 * period <= n and same_bits(got[lo:lo + 4 * period], want[bad:bad + 4 * period]) is None:
                return 'frames dropped at sample %d: exact again %d samples later' % (bad, k * period)
    return None


def exact_noise(label, want_l, want_r, rate=RATE, tries=3):
    """Play the noise burst; from where it starts, the capture is (`want_l`, `want_r`) bit for bit. A busy machine
    can break a capture (a late client leaves a hole, a recorder drops frames or ends short): only a capture that
    shows such a fault is made again, up to `tries`, and every retry is said with its evidence. Any other
    difference fails at once. Returns where the first sound was."""
    period = 8192 if rate > 384000 else QUANTUM
    retries = []
    for attempt in range(1, tries + 1):
        _, (cl, cr) = noise_capture(rate)
        first = first_sound(cl)
        start = first - first_sound(want_l)
        ok, said, faults = True, [], []
        for name, got, want in (('left', cl, want_l), ('right', cr, want_r)):
            seg = got[start:start + len(want)]
            exact = len(seg) == len(want) and same_bits(seg, want) is None
            ok = ok and exact
            said.append('%s: %s' % (name, 'exact' if exact else explain(seg, want)))
            fault = None if exact else capture_fault(got[start:], want, period, rate)
            if fault:
                faults.append('%s %s' % (name, fault))
        if ok:
            break
        if not faults or attempt == tries:
            check(False, '%s: the capture is not the expected sound (capture %d of at most %d; %s)%s'
                  % (label, attempt, tries, '; '.join(said), ('; faults: ' + '; '.join(faults)) if faults else '; no capture fault seen, so no retry'))
        retries.append('capture %d: %s' % (attempt, '; '.join(faults)))
        say('%s: retried %dx: %s' % (label, len(retries), retries[-1]))
    say('%s: the capture is the expected sound bit for bit over %d frames (capture %d of at most %d%s)'
        % (label, len(want_l), attempt, tries, ('; retried %dx: %s' % (len(retries), ' | '.join(retries))) if retries else '; no retry'))
    return first


def harmonics(x, rate, upto=5):
    """The levels in dBFS of harmonics 1..upto of 997 Hz over one second (a whole number of cycles)."""
    seg = x[:rate].astype(np.float64)
    spec = 2 * np.abs(np.fft.rfft(seg)) / len(seg)
    return [20 * math.log10(max(spec[997 * h], 1e-12)) for h in range(1, upto + 1)]


def chain_mult(tv):
    """The preamp's multiplier as the chain holds it: the reserve the view names, in dB, as the config writes it
    (a double) and the graph reads it (a float32). `pw-dump` prints the held value to six digits only, so it is
    checked against this, not used."""
    want = np.float32(10 ** (-tv['reserve_db'] / 20))
    held = A.chain_params()
    for name in ('lpre:Mult', 'rpre:Mult'):
        if abs(held[name] - float(want)) > 2e-6:
            raise Fail('the chain\'s %s is %.7f, the reserve %.2f dB makes %.7f' % (name, held[name], tv['reserve_db'], want))
    return want


# ---- the phases ----------------------------------------------------------------------------------

def set_up(conn):
    """The tube stage loaded and off, nothing else in the chain, a stream (silence) playing."""
    silence_on()
    tube_cmd('on')
    wait_tube(conn, 'the stage loaded', lambda t: t['loaded'] and t['on'], 20)
    A.wait_until('the node to hold the stage\'s ports', lambda: 'on' in tube_ports(), 10)
    tube_cmd('off')
    wait_tube(conn, 'the stage off and loaded', lambda t: t['loaded'] and not t['on'], 15)
    wait_node_on(0.0, 10)


def eq_flat_on(conn):
    """The EQ on with one peak at 0 dB (every biquad it holds leaves the sound alone, to the bit)."""
    if view(conn)['on']:
        return
    conn.eq({'op': 'set', 'index': 1, 'kind': 'PK', 'f': 1000.0, 'g': 0.0, 'q': 1.0, 'done': True})
    conn.eq({'op': 'mode', 'on': True})
    A.wait_until('the EQ on', lambda: view(conn)['on'], 10)
    time.sleep(1.5)


def t1(conn):
    say('T1 the stage loaded and off passes the EQ\'s sound bit for bit, L samples late')
    force('clock.force-quantum', QUANTUM)
    try:
        # The control: the chain with the crossfeed alone, at 0 percent, no tube node. It adds no
        # delay to the direct path and fixes where the stream starts; the stage's chain then starts
        # that many whole periods away, plus L.
        silence_on()
        svolder('host', 'crossfeed', 'on')
        svolder('host', 'crossfeed', 'level', '0')
        A.wait_until('the crossfeed chain', lambda: A.node(CHAIN) and view(conn)['crossfeed']['on'], 15)
        time.sleep(1.5)
        (xl, xr), (cl, cr) = noise_capture()
        s0c = first_sound(cl)
        corr = float(np.corrcoef(cl[s0c:s0c + 8192], xl[:8192])[0, 1])
        check(corr > 0.95 and len(cl) >= s0c + len(xl),
              'T1 control: the crossfeed chain plays the noise, starting at %d (correlation %.4f; %s)' % (s0c, corr, explain(cl[s0c:], xl)))
        svolder('host', 'crossfeed', 'off')
        A.wait_until('the crossfeed off', lambda: not view(conn)['crossfeed']['on'], 10)
        set_up(conn)
        tv = tview(conn)
        mult = chain_mult(tv)
        # The view and the oracle's stage agree on L; PipeWire reports the same for the chain's
        # node.
        src = WORK + '/noise-48000.f32'
        orc = WORK + '/t1-oracle.f32'
        L = oracle(RATE, False, 0.0, tv, src, orc)['latency']
        check(tv['latency'] == L, 'T1 the view\'s latency %d is the oracle stage\'s %d' % (tv['latency'], L))
        reported = process_latency()
        check(reported == L, 'T1 PipeWire reports a process latency of %s samples for the chain\'s node (L %d)' % (reported, L))
        want_l, want_r = raw_stereo(orc)
        want_l, want_r = want_l * mult, want_r * mult
        check(abs(20 * math.log10(float(mult))) > 4.0,
              'T1 the preamp carries the reserve (Mult %.6f = %.2f dB)' % (mult, 20 * math.log10(float(mult))))
        s0 = exact_noise('T1 stage off, EQ off', want_l, want_r)
        shift = (s0 - s0c) % QUANTUM
        say('T1 first sound at %d (control %d): %d samples later, modulo the %d-sample period; L %d' % (s0, s0c, shift, QUANTUM, L))
        check(shift == L, 'T1 the stage\'s chain plays L = %d samples later than the control (%d)' % (L, shift))
        # The same with the EQ on and one peak at 0 dB: the chain now holds the biquads, which a 0
        # dB peak leaves alone.
        eq_flat_on(conn)
        tv = tview(conn)
        check(tv['loaded'] and not tv['on'], 'T1 with the EQ on the stage is still loaded and off')
        exact_noise('T1 stage off, EQ on', want_l, want_r)
    finally:
        force('clock.force-quantum', 0)


def held_capture(label, take, spans, tries=3):
    """A recording of a steady tone that is measured: `take(attempt)` makes it and returns (left, right). A busy
    machine can leave a hole in a capture (a run of exact zeros, which the tone has none of) that would turn into a
    wrong measure: a capture with a hole inside `spans` (sample ranges, see burst.capture_hole) is made again, up to
    `tries`, and every retry is said with the hole. Failing with the hole named when no try is clean."""
    seen = []
    for attempt in range(1, tries + 1):
        cl, cr = take(attempt)
        hole = capture_hole((('L', cl), ('R', cr)), RATE, spans)
        if hole is None:
            if seen:
                say('%s: capture %d of at most %d has no hole (retried %dx: %s)' % (label, attempt, tries, len(seen), ' | '.join(seen)))
            return cl, cr
        seen.append('capture %d: %s' % (attempt, hole))
        if attempt == tries:
            check(False, '%s: every one of %d captures has a hole (%s)' % (label, tries, ' | '.join(seen)))
        say('%s: retried %dx: %s' % (label, len(seen), seen[-1]))


def t2(conn):
    say('T2 on: H2 to H5 of a 997 Hz tone against the oracle, every voicing at Amount 0')
    tone = ensure_tone()
    tube_cmd('set', 'amount=0', 'noise=0', 'drift=0')
    rows = []
    for voicing in VOICINGS:
        tube_cmd('voicing', voicing)
        tube_cmd('set', 'amount=0')
        wait_tube(conn, 'the voicing', lambda t: t['settings']['voicing'] == VOICINGS.index(voicing), 10)
        silence_on()
        player = play(tone, 'svtone')
        time.sleep(0.5)

        def take(attempt):
            if attempt > 1:   # off, then on, and the same wait: the window is the first try's
                tube_cmd('off')
                wait_tube(conn, 'the stage off', lambda t: not t['on'], 10)
                wait_node_on(0.0, 15)
            t_on = time.monotonic()
            tube_cmd('on')
            wait_tube(conn, 'the stage on', lambda t: t['on'], 10)
            wait_node_on(1.0, 10)
            time.sleep(max(0.0, t_on + 5.2 - time.monotonic()))
            rec = Rec32()
            time.sleep(2.2)
            return rec.finish()
        # The capture is read from 0.8 s in (one second of it).
        cl, cr = held_capture('T2 %s' % voicing, take, [(int(0.8 * RATE), None)])
        ports = tube_ports()
        tv = tview(conn)
        A.stop(player)
        A.wait_until('the tone to leave', lambda: not A.node('svtone'), 5)
        tube_cmd('off')
        wait_tube(conn, 'the stage off', lambda t: not t['on'], 10)
        offset = ports['offset']
        # The offset is the chain's own: it is the reserve the view names (the node's volume is 0
        # dB, the drive does not follow, the speakers are off).
        check(abs(offset - tv['reserve_db']) < 0.05, 'T2 %s: the node\'s offset %.4f dB is the reserve %.2f dB' % (voicing, offset, tv['reserve_db']))
        # The stage sees what the chain's preamp left of the tone: the oracle is given that.
        m = chain_mult(tv)
        tl, tr = raw_stereo(tone)
        stereo_raw(WORK + '/t2-in.f32', tl[:8 * RATE] * m, tr[:8 * RATE] * m)
        ran = oracle(RATE, True, offset, tv, WORK + '/t2-in.f32', WORK + '/t2-oracle.f32')
        # Every control the oracle ran with is what the node holds (the node's dump has six digits).
        want = ran['ports']
        off = {k: (ports.get(k), v) for k, v in want.items()
               if ports.get(k) is None or abs(float(ports[k]) - v) > 2e-6 * max(1.0, abs(v))}
        check(len(want) == 23 and not off and set(ports) == set(want),
              'T2 %s: the node holds all %d controls the oracle ran with (differing: %s; extra: %s)'
              % (voicing, len(want), off or 'none', sorted(set(ports) - set(want)) or 'none'))
        ol, orr = raw_stereo(WORK + '/t2-oracle.f32')
        for name, got, exp in (('L', cl, ol), ('R', cr, orr)):
            # One second of the capture that starts 0.8 s in; the oracle's, at the same time after
            # its start.
            g = harmonics(got[int(0.8 * RATE):], RATE)
            e = harmonics(exp[int(6.0 * RATE):], RATE)
            for h in (2, 3, 4, 5):
                got_dbc, exp_dbc = g[h - 1] - g[0], e[h - 1] - e[0]
                if e[h - 1] < H_FLOOR_DBFS:
                    ok = g[h - 1] < H_QUIET_DBFS
                    how = 'oracle %.1f dBFS is under %.0f: the capture\'s %.1f dBFS is held under %.0f' % (e[h - 1], H_FLOOR_DBFS, g[h - 1], H_QUIET_DBFS)
                else:
                    ok = abs(got_dbc - exp_dbc) <= H_TOL_DB
                    how = 'capture %.2f dBc, oracle %.2f dBc (%+.2f dB)' % (got_dbc, exp_dbc, got_dbc - exp_dbc)
                rows.append((voicing, name, h, got_dbc, exp_dbc))
                check(ok, 'T2 %s %s H%d: %s' % (voicing, name, h, how))
        say('T2 %s: offset %.2f dB, fundamental %.2f dBFS (oracle %.2f)' % (voicing, offset, harmonics(cl[int(0.8 * RATE):], RATE)[0], harmonics(ol[int(6.0 * RATE):], RATE)[0]))
    S['t2'] = rows
    tube_cmd('voicing', 'otl')


def user_systemctl(*words):
    """The user's systemd manager, reached through its own runtime directory (the private environment points
    elsewhere). Used only with T3's own transient unit name."""
    env = {k: v for k, v in os.environ.items() if k in ('PATH', 'HOME', 'LANG')}
    env['XDG_RUNTIME_DIR'] = '/run/user/%d' % os.getuid()
    return subprocess.run(['systemctl', '--user'] + list(words), env=env, capture_output=True, text=True, timeout=30)


def t3(manager):
    """A plugin that cannot load, under the daemon's `manager` ('child', or 'systemd': the unit of
    systemctl-shim.sh, a transient unit of the user manager that runs against the private PipeWire only)."""
    tag = '-t3' if manager == 'child' else '-t3s'
    say('T3 (%s manager) a plugin that cannot load: the chain falls back, the EQ plays, the view says why' % manager)
    broken = WORK + '/broken.so'
    with open(broken, 'wb') as f:
        f.write(b'not a shared object, a plugin that cannot be loaded\n' * 20)
    extra = {'SVOLDER_TUBE_PLUGIN': broken}
    unit = None
    if manager == 'systemd':
        unit = 'svolder-e2e-eq-%d.service' % os.getpid()
        extra.update(SVOLDER_HOST_EQ_MANAGER='systemd', SVOLDER_SYSTEMCTL=SHIM, T3S_UNIT=unit, T3S_RUN=RUN,
                     T3S_LOG=RUN + '/t3s-unit.log')
        # Nothing of this name may be there before.
        check(not user_systemctl('list-units', '--all', '--no-legend', unit).stdout.strip(), 'T3 the transient unit %s is not there yet' % unit)
    # A fresh state of its own: the first switch-on is the one that loads the node.
    XDG_ROOT[0] = 'tube-xdg' + tag
    p = conn = None
    try:
        p, conn = start_daemon(extra, tag)
        tone_wav = RUN + '/tone.wav'
        A.tone_wav(tone_wav)
        A.STATE['tone'] = A.spawn('pw-cat', '-p', '--properties', 'node.name=svtone', tone_wav)
        A.wait_until('the tone', lambda: A.node('svtone'))
        ok, _, base = A.wait_level(0.0, A.TONE_DBFS, 0.1, 15)
        check(ok, 'T3 the tone reaches the sink at %.1f dBFS with nothing on' % A.TONE_DBFS)
        check(not tview(conn)['loaded'], 'T3 the stage starts unloaded')
        conn.eq({'op': 'set', 'index': 1, 'kind': 'PK', 'f': 1000.0, 'g': -6.0, 'q': 1.0, 'done': True})
        conn.eq({'op': 'mode', 'on': True})
        A.wait_until('the EQ chain', lambda: A.node(CHAIN), 20)
        A.wait_until('the EQ on', lambda: view(conn)['on'], 10)
        want = A.expected_db(conn.view(), RATE)
        ok, _, lv = A.wait_level(base, want, 0.15, 15)
        check(ok and want < -3.0, 'T3 before the stage: the EQ plays as the model says (%+.3f dB, model %+.3f)' % (lv or 0, want))
        r = svolder('host', 'tube', 'on', ok=False)
        A.wait_until('the note', lambda: tview(conn)['note'], 30)
        tv = tview(conn)
        say('T3 the note: %s' % tv['note'])
        check(r.returncode != 0, 'T3 `svolder host tube on` exits non-zero (%d): %s' % (r.returncode, (r.stdout + r.stderr).strip()[:200]))
        check('without it' in tv['note'] and len(tv['note'].split(';')[0]) > 10,
              'T3 the note names the load failure and that the chain was started without the node: %r' % tv['note'])
        check(not tv['on'] and not tv['loaded'], 'T3 the stage is off and not loaded (on %s, loaded %s)' % (tv['on'], tv['loaded']))
        check(A.settles(lambda: A.node(CHAIN) is not None and not tube_ports(), 15),
              'T3 the EQ chain runs without a tube node (%d tube ports)' % len(tube_ports()))
        want = A.expected_db(conn.view(), RATE)
        ok, _, lv = A.wait_level(base, want, 0.15, 15)
        check(ok and want < -3.0, 'T3 after the failed load the EQ still plays as the model says (%+.3f dB, model %+.3f)' % (lv or 0, want))
        check(view(conn)['on'] and view(conn)['live'], 'T3 the view says the EQ is on and live')
        if unit:
            facts = user_systemctl('show', unit, '-p', 'ActiveState', '-p', 'NRestarts', '-p', 'MainPID', '-p', 'Environment')
            say('T3 the unit after the fallback: %s' % ' '.join(facts.stdout.split()))
            env = facts.stdout
            check('ActiveState=active' in facts.stdout, 'T3 the transient unit %s is active after the fallback' % unit)
            check('PIPEWIRE_RUNTIME_DIR=%s' % RUN in env and 'PIPEWIRE_REMOTE=svolder-e2e-0' in env,
                  'T3 the unit\'s environment is the private PipeWire\'s only')
    finally:
        XDG_ROOT[0] = 'tube-xdg'
        old = A.STATE.pop('tone', None)
        if old is not None:
            A.stop(old)
        if p is not None:
            try:
                stop_daemon(p, conn, chain_ends=unit is None)
            finally:
                if unit:
                    # The daemon's own stop may have left the unit up: stopped here by its exact
                    # name, whatever happened.
                    user_systemctl('stop', unit)
                    user_systemctl('reset-failed', unit)
        elif unit:
            user_systemctl('stop', unit)
            user_systemctl('reset-failed', unit)
    if unit:
        check(not user_systemctl('list-units', '--all', '--no-legend', unit).stdout.strip(), 'T3 the transient unit %s is gone' % unit)
        A.wait_until('the unit\'s chain to end', lambda: A.node(CHAIN) is None and not A._private_pids('host-eq.conf'), 15)


def t4(conn):
    say('T4 a knob stream: `amount` every 50 ms for 10 s keeps the stream')
    tone = ensure_tone()
    silence_on()
    player = play(tone, 'svtone')
    tube_cmd('voicing', 'otl')
    tube_cmd('on')
    wait_tube(conn, 'the stage on', lambda t: t['on'], 10)
    time.sleep(2.0)
    node0 = A.which(A.node(CHAIN))
    pids0 = A._private_pids('host-eq.conf')
    # PipeWire says a late client or a graph xrun at log level 3 (the run's level is 2): raised for
    # the stream only.
    force('log.level', 3)
    seen, stop = [], threading.Event()

    def sample():
        # What the node holds, a few times while the stream runs: the changes arrive during it, not
        # at its end.
        while not stop.wait(1.8):
            try:
                seen.append(tube_ports().get('amount'))
            except Exception:
                pass

    sampler = threading.Thread(target=sample, daemon=True)
    try:
        time.sleep(0.5)
        x0 = xrun_count()
        rec = Rec32()
        time.sleep(0.5)
        calls, late, procs = 0, 0, []
        sampler.start()
        t0 = time.monotonic()
        for i in range(200):
            due = t0 + i * 0.05
            now = time.monotonic()
            if now < due:
                time.sleep(due - now)
            elif now - due > 0.05:
                late += 1
            amount = -3.0 + 6.0 * (0.5 + 0.5 * math.sin(2 * math.pi * i / 50.0))
            # One process per change, started on the beat and not waited for (a start costs more
            # than the beat).
            procs.append(subprocess.Popen([SVOLDER, 'host', 'tube', 'set', 'amount=%.2f' % amount], env=cli_env(),
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True))
            calls += 1
        took = time.monotonic() - t0
        stop.set()
        sampler.join(10)
        refused = [p.communicate(timeout=60)[1].strip() for p in procs if p.wait(timeout=60) != 0]
        time.sleep(0.6)
        cl, cr = rec.finish()
        xr = xrun_count() - x0
    finally:
        stop.set()
        force('log.level', 2)
    check(not refused, 'T4 every one of the %d commands was answered (%d refused: %s)' % (calls, len(refused), refused[:1]))
    node1 = A.which(A.node(CHAIN))
    pids1 = A._private_pids('host-eq.conf')
    final = tview(conn)
    A.stop(player)
    A.wait_until('the tone to leave', lambda: not A.node('svtone'), 5)
    S['t4_xruns'] = xr
    gap, runs = A.longest_zero_ms(cl, RATE)
    gap_r, _ = A.longest_zero_ms(cr, RATE)
    values = sorted({round(float(v), 2) for v in seen if v is not None})
    say('T4 %d changes in %.2f s (%d late by more than one period), xruns %d, longest near-zero run %.2f ms (L) %.2f ms (R), '
        'the node held %d distinct amounts in %d samples during the stream (%s)'
        % (calls, took, late, xr, gap, gap_r, len(values), len(seen), values))
    check(xr == 0, 'T4 no xrun line in the logs of the private PipeWire (log level 3) during the stream (%d)' % xr)
    check(max(gap, gap_r) <= 1.0, 'T4 no near-zero run over 1 ms in the capture: no gap (%.2f ms)' % max(gap, gap_r))
    check(len(values) >= 3, 'T4 the changes reach the node during the stream: it held %d distinct amounts (%s)' % (len(values), values))
    check(node0 == node1 and pids0 == pids1, 'T4 the chain was not restarted (node %s then %s, pids %s then %s)' % (node0, node1, pids0, pids1))
    last = -3.0 + 6.0 * (0.5 + 0.5 * math.sin(2 * math.pi * 199 / 50.0))
    A.wait_until('the last amount to reach the node', lambda: abs(tube_ports().get('amount', 99) - round(last, 2)) < 0.02, 5)
    check(final['on'] and abs(final['settings']['otl']['amount'] - round(last, 2)) < 0.02,
          'T4 the stage is on and holds the last amount (%.2f dB)' % final['settings']['otl']['amount'])
    peak = float(max(np.abs(cl).max(), np.abs(cr).max()))
    check(peak <= 10 ** (TONE_DBFS / 20) * 1.01, 'T4 the stream never plays over the input\'s level (peak %.4f)' % peak)
    tube_cmd('set', 'amount=0')
    tube_cmd('off')
    wait_tube(conn, 'the stage off', lambda t: not t['on'], 10)


T5_ZERO_MS = 100.0  # the longest near-zero run the recording over the change may hold


def t5(conn):
    say('T5 a rate change while on: back off with its settings, the plugin kept, no burst; 768 kHz passes through')
    tone = ensure_tone()
    eq_flat_on(conn)
    tube_cmd('voicing', 'set')
    tube_cmd('set', 'amount=4')
    before = tview(conn)['settings']
    silence_on()
    player = play(tone, 'svtone')
    tube_cmd('on')
    wait_tube(conn, 'the stage on', lambda t: t['on'], 10)
    wait_node_on(1.0, 10)
    files0 = plugin_files()
    time.sleep(1.5)

    def take_on(_attempt):
        rec = Rec32()
        time.sleep(1.4)
        return rec.finish()
    h_on = harmonics(held_capture('T5 stage on', take_on, [(int(0.3 * RATE), None)])[0][int(0.3 * RATE):], RATE)

    # The recording that spans the change; its last second is the stage after it.
    def take_change(attempt):
        if attempt > 1:   # the change is made again from the start state: 48 kHz, the stage on
            force('clock.force-rate', 0)
            A.wait_until('the sink back at 48000', lambda: A.sink_rate() == RATE, 15)
            tube_cmd('on')
            wait_tube(conn, 'the stage on', lambda t: t['on'], 10)
            wait_node_on(1.0, 10)
            time.sleep(1.5)
        rec = Rec32()
        time.sleep(0.5)
        force('clock.force-rate', 44100)
        A.wait_until('the sink at 44100', lambda: A.sink_rate() == 44100, 10)
        wait_tube(conn, 'the stage back off', lambda t: not t['on'] and t['loaded'], 20)
        # The node itself is turned off (it keeps the controls it was given across a rate change
        # until told).
        wait_node_on(0.0, 15)
        time.sleep(3.0)
        return rec.finish()
    # Read: the stage-on head (the burst measure's reference) and the last second (the H2 line). A
    # dropout at the change itself is the burst measure's to skip.
    cl, cr = held_capture('T5 rate change', take_change, [(0, int(0.45 * RATE)), (-RATE - 2000, -2000)])
    A.stop(player)
    A.wait_until('the tone to leave', lambda: not A.node('svtone'), 5)
    after = tview(conn)
    peak = float(max(np.abs(cl).max(), np.abs(cr).max()))
    h_off = harmonics(cl[-RATE - 2000:-2000], RATE)
    held = tube_ports()
    say('T5 H2 %.1f dBc on at 48000 Hz; %.1f dBc after the change to 44100 Hz; the node reads on = %r, the view says on %s, note %r'
        % (h_on[1] - h_on[0], h_off[1] - h_off[0], held.get('on'), after['on'], after['note']))
    check(float(held.get('on', -1)) == 0.0, 'T5 the node itself holds on = 0 after the rate change (it reads %r)' % held.get('on'))
    check(h_on[1] - h_on[0] > -60.0, 'T5 the stage colours the tone while on (H2 %.1f dBc)' % (h_on[1] - h_on[0]))
    check(not after['on'] and after['loaded'], 'T5 the stage is off and the node still in the chain after the rate change (on %s, loaded %s)' % (after['on'], after['loaded']))
    check(h_off[1] - h_off[0] < -90.0, 'T5 the tone plays clean after the rate change: the stage is off (H2 %.1f dBc)' % (h_off[1] - h_off[0]))
    check(after['settings'] == before, 'T5 the settings are kept across the rate change (SET, amount 4)')
    check(plugin_files() == files0 and files0, 'T5 the plugin file is still on disk (%s)' % files0)
    check(peak <= 10 ** (TONE_DBFS / 20) * 1.01, 'T5 no burst through the change: the peak never passes the input\'s (%.4f)' % peak)
    # A burst under the tone's own peak passes the line above: look at what is left of each 2.5 ms
    # once the tone is fitted out, as the stage's own colour (on, before the change) and the quiet
    # tail set it.
    worst, limit, at = max((burst_over_db(c[:-2000], RATE, TONE_HZ) for c in (cl, cr)), key=lambda r: r[0] - r[1])
    check(worst <= limit, 'T5 no burst at the change: no 2.5 ms window leaves more than %.1f dBc once the tone is fitted out (the most: %.1f dBc at %.2f s)'
          % (limit, worst, at))
    # The burst measure skips the windows at a dropout, so the dropout's own length is bounded here.
    zero_l, zero_r = A.longest_zero_ms(cl, RATE)[0], A.longest_zero_ms(cr, RATE)[0]
    say('T5 the longest near-zero run in the change recording: %.2f ms (L) %.2f ms (R), bound %.1f ms' % (zero_l, zero_r, T5_ZERO_MS))
    check(max(zero_l, zero_r) <= T5_ZERO_MS, 'T5 no dropout at the change: no near-zero run over %.1f ms (%.2f ms)' % (T5_ZERO_MS, max(zero_l, zero_r)))
    force('clock.force-rate', 0)
    A.wait_until('the sink back at 48000', lambda: A.sink_rate() == RATE, 10)
    # 768 kHz: a loaded node passes the EQ's sound through, bit for bit.
    force('clock.force-quantum', 8192)   # long cycles: a 768 kHz graph with short ones starves on a busy machine
    force('clock.force-rate', 768000)
    try:
        ok = A.settles(lambda: A.sink_rate() == 768000, 10.0)
        check(ok, 'T5 the private sink runs at 768000 Hz (%s)' % A.sink_rate())
        wait_tube(conn, 'the stage loaded and off', lambda t: t['loaded'] and not t['on'], 15)
        time.sleep(1.0)
        tv = tview(conn)
        check(tv['loaded'] and not tv['on'], 'T5 at 768 kHz the stage is loaded and off (loaded %s, on %s)' % (tv['loaded'], tv['on']))
        check(bool(tube_ports()), 'T5 at 768 kHz the tube node is in the chain (%d controls)' % len(tube_ports()))
        mult = chain_mult(tv)
        left, right = noise_pair(768000, 2 * 768000, 768000 // 2)
        exact_noise('T5 768 kHz, stage loaded and off', left * mult, right * mult, 768000)
        reported = process_latency()
        check(reported == 0 and tv['latency'] == 0,
              'T5 at 768 kHz the stage adds no delay: PipeWire reports %s samples, the view %d' % (reported, tv['latency']))
    finally:
        force('clock.force-rate', 0)
        force('clock.force-quantum', 0)
        A.wait_until('the sink back at 48000', lambda: A.sink_rate() == RATE, 15)


def main():
    proof = A.tool('bash', A.LAUNCHER, 'proof')
    if proof.returncode != 0:
        A.refuse('proof failed, nothing plays: ' + proof.stdout + proof.stderr)
    say(proof.stdout.strip())
    for path in (ORACLE, SVOLDER, os.path.join(REPO, 'target/debug/svolderd')):
        if not os.access(path, os.X_OK):
            A.refuse('no %s (make host-e2e builds it)' % path)
    os.makedirs(WORK, exist_ok=True)
    if PROOF_PLUGIN:
        say('HOST_E2E_TUBE_PLUGIN: the daemon loads %s instead of the embedded plugin; a phase must fail' % PROOF_PLUGIN)
    say('load at the start: ' + A._load())
    start_bus()
    extra = {'SVOLDER_TUBE_PLUGIN': PROOF_PLUGIN} if PROOF_PLUGIN else None
    daemon, conn = start_daemon(extra)
    v = conn.view()
    check(v.get('eq') and v['eq']['unavailable'] is None, 'the daemon serves the computer EQ')
    check(v['eq']['tube']['loaded'] is False and not A.node(CHAIN), 'the stage starts unloaded and no chain runs')
    try:
        for name, phase in (('1', t1), ('2', t2), ('4', t4), ('5', t5)):
            if not ONLY or name in ONLY:
                phase(conn)
    finally:
        for p, _ in S['silence']:
            A.stop(p)
        S['silence'] = []
    stop_daemon(daemon, conn)
    if not ONLY or '3' in ONLY:
        # A dev run may name the manager: 3c (child) or 3s (systemd) alone.
        for manager, letter in (('child', 'c'), ('systemd', 's')):
            if not (set(ONLY) & {'c', 's'}) or letter in ONLY:
                t3(manager)
    if ONLY:
        say('host-e2e-tube: dev run of phases %s: not a pass' % ONLY)
        A.STATE['dev'] = True
        return
    say('host-e2e-tube: T2 H2-H5 rows %d, T4 xruns %d' % (len(S.get('t2', [])), S.get('t4_xruns', -1)))
    say('host-e2e-tube: PASS')


if __name__ == '__main__':
    import signal
    signal.signal(signal.SIGTERM, A._on_term)
    code = 0
    try:
        main()
        if A.STATE.get('dev'):
            code = 3
    except Fail as e:
        print('host-e2e-tube: FAIL: %s' % e, file=sys.stderr)
        code = 1
    except KeyboardInterrupt:
        print('host-e2e-tube: interrupted', file=sys.stderr)
        code = 130
    finally:
        for p, _ in S['silence']:
            A.stop(p)
        for what in ('clock.force-rate', 'clock.force-quantum'):
            A.tool('pw-metadata', '-n', 'settings', '0', what, '0')
        A.cleanup()
    sys.exit(code)
