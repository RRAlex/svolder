# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The pty relay of make screenshots-kitty: it runs inside the terminal window, runs the TUI on a
pty of its own, hands the terminal's replies to it (the kitty graphics query among them), sends
the keys of each shot, waits until the TUI has sent kitty pictures since the keys, and takes the
window with ImageMagick's import.

    python3 -I screenshots-kitty-relay.py --display :N --out DIR \
        --shot NAME:KEYS [--shot ...] -- COMMAND [ARGS...]

KEYS are sent as Python escapes (`\\x1b[C` is the right arrow). After each shot's keys the relay
waits for PICTURES kitty transmissions (`ESC _ G ... a=T`) and takes DIR/NAME.png, the window's
pixels cropped to the pty's pixel size, as given by the terminal. The waits end at DEADLINE
seconds, which is a failure. When the shots are done it sends `q` and `y` (the quit question) and
exits with the TUI's status; the transmissions it counts are in DIR/relay.log."""
import argparse
import fcntl
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time

PICTURES = 40
DEADLINE = 45.0
SETTLE = 4.0
APC = b'\x1b_G'


def winsize(fd):
    return struct.unpack('HHHH', fcntl.ioctl(fd, termios.TIOCGWINSZ, b'\0' * 8))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--display', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--shot', action='append', default=[])
    ap.add_argument('command', nargs=argparse.REMAINDER)
    args = ap.parse_args()
    command = [c for c in args.command if c != '--']
    shots = []
    for spec in args.shot:
        name, _, keys = spec.partition(':')
        shots.append((name, keys.encode().decode('unicode_escape').encode('latin-1')))

    rows, cols, xpix, ypix = winsize(0)
    pid, master = pty.fork()
    if pid == 0:
        os.execvp(command[0], command)
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, xpix, ypix))

    def resize(*_):
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', *winsize(0)))
        os.kill(pid, signal.SIGWINCH)

    signal.signal(signal.SIGWINCH, resize)
    # The terminal's own tty: raw, so that its replies reach the TUI byte for byte.
    saved = termios.tcgetattr(0)
    import tty
    tty.setraw(0)

    seen = 0
    seen_any = [False]
    tail = b''
    log = open(os.path.join(args.out, 'relay.log'), 'w')

    def pump(timeout):
        """Copy what is ready; returns False when the TUI has left."""
        nonlocal seen, tail
        ready, _, _ = select.select([0, master], [], [], timeout)
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                return False
            if not data:
                return False
            os.write(1, data)
            seen_any[0] = True
            window = tail + data
            fresh = window.count(APC)
            fresh -= tail.count(APC)
            seen += fresh
            tail = window[-8:]
        if 0 in ready:
            data = os.read(0, 65536)
            if data:
                os.write(master, data)
        return True

    def wait_for(count, what):
        target = seen + count
        end = time.monotonic() + DEADLINE
        while seen < target:
            left = end - time.monotonic()
            if left <= 0:
                log.write(f'{what}: only {seen - target + count} of {count} pictures\n')
                log.flush()
                return False
            if not pump(left):
                return False
        return True

    # The first screen comes up: the TUI's first output, then SETTLE seconds of its intro.
    ok = True
    end = time.monotonic() + DEADLINE
    while ok and time.monotonic() < end and not seen_any[0]:
        ok = pump(end - time.monotonic())
    end = time.monotonic() + SETTLE
    while ok and time.monotonic() < end:
        ok = pump(end - time.monotonic())
    ok = ok and seen_any[0]
    for name, keys in shots:
        if not ok:
            break
        os.write(master, keys)
        ok = wait_for(PICTURES, name)
        end = time.monotonic() + SETTLE
        while ok and time.monotonic() < end:
            ok = pump(end - time.monotonic())
        if ok:
            png = os.path.join(args.out, name + '.png')
            subprocess.run(['import', '-display', args.display, '-window', 'root', png],
                           check=True)
            rows, cols, xpix, ypix = winsize(0)
            log.write(f'{name}: {seen} transmissions, {cols}x{rows} cells, window {xpix}x{ypix}\n')
            log.flush()
    log.write(f'seen {seen} ok {ok} \n')
    for key in (b'q', b'y'):
        try:
            os.write(master, key)
        except OSError:
            break
        end = time.monotonic() + 1.0
        while time.monotonic() < end:
            if not pump(max(0.0, end - time.monotonic())):
                break
    termios.tcsetattr(0, termios.TCSADRAIN, saved)
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    os.waitpid(pid, 0)
    log.write('ok\n' if ok else 'failed\n')
    log.close()
    return 0 if ok else 1


sys.exit(main())
