# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Closing the terminal of a run that has it, as a closed window or a dropped ssh session does.

    python3 scripts/tui-hangup-check.py [rounds]    (make tui-hangup-check)

During a daemon walk: `svolder add` is at the walk's name step under a pty, the pty's master is
closed, and the client must leave as a cancelled walk (exit 130, or SIGHUP's own death), never by
SIGABRT or a panic, which is what restoring a dead terminal with a printing call does; the daemon
shows the walk `cancelled`. A SIGTERM with the terminal alive still leaves with 130.

In an interactive shell, whose window is closed: `svolder tui`, `svolder setup` with no daemon and
`svolder tui --demo`. The hangup then comes twice, from the kernel and from the shell. Each leaves
with 0 (the first two may be ended by the second hangup, once their loop is over), and the demo's
daemon and private directory are gone.

The daemon is a fake with no device configured, and every run has temp homes, the fake transport and
no host audio; nothing real is touched."""
import ctypes
import fcntl
import os
import pty
import select
import shutil
import signal
import struct
import sys
import tempfile
import termios

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tmp_base  # noqa: E402
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'web-checks'))
import common  # noqa: E402

OK_EXITS = (130, -signal.SIGHUP)

# The front ends run in a shell: the arguments, what the screen shows once it is up, and the exits
# that are right.
IN_A_SHELL = [
    ('tui', b'connected', (0, -signal.SIGHUP)),
    ('setup', b'quit', (0, -signal.SIGHUP)),
    ('tui --demo', b'connected', (0,)),
]
PR_SET_CHILD_SUBREAPER = 36


def read_until(fd, needle, seconds=15):
    seen = b''
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.2)[0]:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                break
            if not chunk:
                break
            seen += chunk
            if needle in seen:
                return seen
    raise RuntimeError(f'never saw {needle!r}; the screen ended: {seen[-300:]!r}')


def to_the_name_step(daemon):
    pid, fd = pty.fork()
    if pid == 0:
        # the daemon's own environment alone (its temp homes), never the caller's
        env = dict(daemon._environ, TERM='xterm-256color')
        os.execve(common.SVOLDER, [common.SVOLDER, '--socket', f'{daemon.dir}/run/svolder.sock',
                                   'add', '--name', 'Desk'], env)
    size(fd)
    read_until(fd, b'Setup')
    os.write(fd, b'\r')
    read_until(fd, b'dBm')
    os.write(fd, b'\r')
    read_until(fd, b'takes the name')
    return pid, fd


def children(pid):
    with open(f'/proc/{pid}/task/{pid}/children') as f:
        return [int(child) for child in f.read().split()]


def naming(home):
    """The processes whose command line names `home`: the demo's daemon, whose socket is there."""
    found = []
    for pid in filter(str.isdigit, os.listdir('/proc')):
        try:
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                if home.encode() in f.read():
                    found.append(int(pid))
        except OSError:
            pass
    return found


def closed_shell(short, args, needle):
    """Run `svolder <args>` in an interactive shell, close its window once `needle` shows, and
    answer the exit code and what was left behind."""
    home = tempfile.mkdtemp(prefix='sh-', dir=short)
    os.makedirs(f'{home}/config/svolder')
    with open(f'{home}/config/svolder/config.toml', 'w') as f:
        f.write('schema = 1\n[daemon]\nautospawn = false\n')
        if args == 'tui':
            f.write('[[device]]\nname = "demo"\nudid = "0102030405060708"\n')
    env = {
        'PATH': os.environ['PATH'], 'TERM': 'xterm-256color', 'HOME': home, 'TMPDIR': home,
        'XDG_CONFIG_HOME': f'{home}/config', 'XDG_STATE_HOME': f'{home}/state',
        'XDG_DATA_HOME': f'{home}/data', 'XDG_CACHE_HOME': f'{home}/cache', 'XDG_RUNTIME_DIR': home,
        'SVOLDER_TRANSPORT': 'fake', 'SVOLDER_ADAPTER': 'hci-none', 'SVOLDER_HOST': 'off',
        'SVOLDER_SOCKET': f'{home}/not-this.sock', 'SVOLDER_SYSTEMCTL': f'{home}/no-systemctl',
        'SVOLDER_WIREPLUMBER': f'{home}/no-wireplumber', 'SVOLDER_UNITDIR': f'{home}/units',
        'SVOLDER_AUTOEQ_URL': 'http://127.0.0.1:9/',
    }
    shell, fd = pty.fork()
    if shell == 0:
        os.execve('/bin/bash', ['bash', '--norc', '--noprofile', '-i'], env)
    size(fd)
    os.write(fd, f"'{common.SVOLDER}' {args}\n".encode())
    read_until(fd, needle)
    svolder, = children(shell)
    os.close(fd)
    # The shell goes first; this process is the subreaper, so the run it leaves is waited for here.
    code_of(shell)
    code = code_of(svolder)
    left = [name for name in os.listdir(home) if name.startswith('sd-')]
    end = time.time() + 5
    while naming(home) and time.time() < end:
        time.sleep(0.1)
    for pid in naming(home):
        left.append(f'process {pid}')
        os.kill(pid, signal.SIGKILL)
    return code, left


def size(fd):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))


def code_of(pid):
    for _ in range(100):
        done, status = os.waitpid(pid, os.WNOHANG)
        if done:
            return os.waitstatus_to_exitcode(status)
        time.sleep(0.1)
    os.kill(pid, signal.SIGKILL)
    os.waitpid(pid, 0)
    raise RuntimeError('svolder did not leave')


def main():
    # A socket path holds 108 bytes, and a deep checkout's target/ passes them: the daemons' homes
    # go under a short directory of their own.
    short = tmp_base.mkdtemp('svh')
    common.CHECKS = short
    try:
        run(short)
    finally:
        shutil.rmtree(short, ignore_errors=True)


def run(short):
    rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    failed = []
    for n in range(rounds):
        daemon = common.Daemon(blank=True)
        try:
            pid, fd = to_the_name_step(daemon)
            os.close(fd)
            code = code_of(pid)
            states = sorted(s['kind'] for s in daemon.walk_states().values())
            ok = code in OK_EXITS and states == ['cancelled']
            print(f'hangup {n + 1}: exit {code}, walk {states}: {"ok" if ok else "FAIL"}')
            if not ok:
                failed.append(n)
        finally:
            daemon.stop()
    daemon = common.Daemon(blank=True)
    try:
        pid, fd = to_the_name_step(daemon)
        os.kill(pid, signal.SIGTERM)
        code = code_of(pid)
        os.close(fd)
        ok = code == 130
        print(f'sigterm: exit {code}: {"ok" if ok else "FAIL"}')
        if not ok:
            failed.append('sigterm')
    finally:
        daemon.stop()
    ctypes.CDLL(None).prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
    for args, needle, right in IN_A_SHELL:
        for n in range(rounds):
            code, left = closed_shell(short, args, needle)
            ok = code in right and not left
            print(f'closed shell, {args} {n + 1}: exit {code}, left {left}: {"ok" if ok else "FAIL"}')
            if not ok:
                failed.append(f'{args} {n}')
    sys.exit(1 if failed else 0)


main()
