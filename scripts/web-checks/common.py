# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Shared helpers for the browser checks: a throwaway fake daemon, headless Chromium over CDP,
headless Firefox over geckodriver's W3C WebDriver HTTP. Profiles and copies of the web dir live
under target/web-checks/ (both browsers are snaps and cannot see /tmp). Nothing here touches the
user's browser, the installed binaries or ports 8737/8738. Env: SMOKE_WEB (the web dir to serve,
default the tree's), SVOLDERD (a daemon binary, default target/debug/svolderd), SMOKE_EMBEDDED=1
(serve the binary's own copies of the files).
A `Daemon` takes `fleet=[(profile, name, udid)]` (more fake devices, each with its `[[device]]` block),
reads its model (`model(name)`), writes through the web API (`post`) and can take its first device off
the air on the check's own cue (`drop()`, through SVOLDER_FAKE_GONE_FILE: no clock, so a loaded machine
cannot reorder it)."""
import asyncio
import atexit
import base64
import functools
import http.server
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request

# the browsers are snaps here, found on PATH when they are there
CHROMIUM = shutil.which('chromium') or '/snap/bin/chromium'
GECKODRIVER = shutil.which('geckodriver') or '/snap/bin/geckodriver'
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CHECKS = f'{REPO}/target/web-checks'
WEB = os.environ.get('SMOKE_WEB', f'{REPO}/bins/svolderd/web')
SVOLDERD = os.environ.get('SVOLDERD', f'{REPO}/target/debug/svolderd')
SVOLDER = os.environ.get('SVOLDER', f'{REPO}/target/debug/svolder')
# Read the page's files from the tree (the developer's switch), unless the run asks for the
# binary's own copies (SMOKE_EMBEDDED=1).
LIVE_ASSETS = os.environ.get('SMOKE_EMBEDDED') != '1' and os.environ.get('SVOLDERD') is None


def stills(check):
    """The folder a check keeps its pictures in: $WEB_CHECK_SHOTS, or one of the check's own under target/ (/tmp is memory on many machines)."""
    return os.environ.get('WEB_CHECK_SHOTS') or f'{CHECKS}/stills/{check}'

os.makedirs(CHECKS, exist_ok=True)

# The files each browser check loads, for touched.py: the page's own requests (path only, the
# daemon's address left out) of every browser this process ran, kept in
# target/web-checks/deps/<script>-<engine>@<pid>.txt, one path per line, rewritten when a browser
# closes (touched.py unions the files of a label).
DEPS = f'{CHECKS}/deps'
_loaded = {}


def _note_loaded(engine, urls):
    """Add the page's own requests (`urls`, absolute) to this check's record."""
    label = f'{os.path.splitext(os.path.basename(sys.argv[0] or "check"))[0]}-{engine}'
    paths = _loaded.setdefault(label, set())
    for u in urls:
        p = urllib.parse.urlsplit(u)
        if p.scheme == 'http' and p.hostname == '127.0.0.1':
            paths.add(p.path)


def _write_loaded():
    """Write each record; a failure to write never fails the check."""
    try:
        os.makedirs(DEPS, exist_ok=True)
        for label, paths in _loaded.items():
            if paths:
                # one file per process: the sweeps run children of the same check side by side
                with open(f'{DEPS}/{label}@{os.getpid()}.txt', 'w') as f:
                    f.write(''.join(f'{p}\n' for p in sorted(paths)))
    except OSError:
        pass


# every browser started, closed at exit even when a check dies
_live = []
atexit.register(lambda: [b.close() for b in list(_live)])
# a TERM (the runner's, or a timeout's) runs the atexit above instead of leaving browsers and
# daemons behind
signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def scratch(prefix):
    return tempfile.mkdtemp(prefix=prefix, dir=CHECKS)


def remove_tree(path):
    """Delete a scratch directory, trying again while something still writes into it (a browser's
    helper process that outlives its parent for a moment)."""
    for _ in range(50):
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return
        time.sleep(0.1)


def kill_using(path):
    """Kill every process that has `path` on its command line (a browser's helper processes, which
    leave the browser's process group, carry its profile's path), and wait until they are gone."""
    for _ in range(50):
        found = []
        for pid in os.listdir('/proc'):
            if not pid.isdigit() or int(pid) == os.getpid():
                continue
            try:
                with open(f'/proc/{pid}/cmdline', 'rb') as f:
                    if path.encode() in f.read():
                        found.append(int(pid))
            except OSError:
                continue
        if not found:
            return
        for pid in found:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
        time.sleep(0.1)


def reap(proc, secs=10):
    """Ask a process to end, kill it when it does not, and wait for it either way; its whole
    process group goes with it when it was started as a group leader."""
    proc.terminate()
    try:
        proc.wait(secs)
    except Exception:
        proc.kill()
        proc.wait()
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:
        pass


# The address every check's daemon reaches AutoEq at unless the check says another: a port nothing
# listens on, so no daemon of a check ever reaches the real host (SVOLDER_AUTOEQ_URL, the
# `results/` directory). The virtual speakers' sources are on the same dead port
# (SVOLDER_SPEAKERS_URL).
NO_AUTOEQ = 'http://127.0.0.1:9/results/'
NO_SPEAKERS = 'http://127.0.0.1:9/'
AUTOEQ_FIXTURE = f'{REPO}/scripts/web-checks/fixtures/autoeq'


class AutoEqFixture:
    """A loopback server (port 0) for AutoEq's `results/` directory, served from the folder under
    scripts/web-checks/fixtures/autoeq/: a daemon given `url` as its SVOLDER_AUTOEQ_URL reads the
    small INDEX.md and the ParametricEQ.txt files there and nothing else. `requests` is every path
    asked for, in order."""

    def __init__(self, root=AUTOEQ_FIXTURE):
        requests = self.requests = []

        class Handler(http.server.SimpleHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                super().do_GET()

            def log_message(self, *_):
                pass

        self._server = http.server.ThreadingHTTPServer(
            ('127.0.0.1', 0), functools.partial(Handler, directory=root))
        self.url = f'http://127.0.0.1:{self._server.server_address[1]}/results/'
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def stop(self):
        self._server.shutdown()
        self._server.server_close()


class Daemon:
    """A fake daemon with its web UI on a free loopback port, homes under one temp dir. `host` is
    the daemon's SVOLDER_HOST: `off` (the default: no player, no card on the page) or `fake` (a
    fake player with a cover, and a route on a Schiit sink named for the device). `drop()` takes
    the first device off the air on the check's own cue. `blank` configures no device at all (the
    fake first device is still on the air, unconfigured), the first success of a fresh install.
    `reading=False` does not wait for a device's reading: the model route answers nobody who has
    not signed in, so a section without `auth = "none"` or a guest view would wait in vain.
    Every daemon runs with its own HOME, no adapter (`hci-none`), no systemctl and no AutoEq
    server (`SVOLDER_AUTOEQ_URL` on the discard port), whatever the check's `env` adds."""

    def __init__(self, profile='gungnir2-v2', env=None, name='Gungnir 2', web='auth = "none"',
                 more=(), host='off', fleet=(), blank=False,
                 reading=True):
        self.dir = scratch('daemon-')
        self.port = free_port()
        home = self.dir
        # `fleet` is `[(profile, name, udid)]`: devices beside the first, each a `[[device]]` block
        # and a fake of its profile (SVOLDER_FAKE_MORE); `more` is `[(name, udid)]` for blocks
        # alone
        more = list(more) + [(n, u) for _, n, u in fleet]
        for sub in ('config/svolder', 'state', 'data', 'cache', 'run'):
            os.makedirs(f'{home}/{sub}', exist_ok=True)
        os.chmod(f'{home}/run', 0o700)
        with open(f'{home}/config/svolder/config.toml', 'w') as f:
            others = ''.join(f'[[device]]\nname = "{n}"\nudid = "{u}"\npassphrase = "1234"\n\n'
                             for n, u in more)
            first = '' if blank else (f'[[device]]\nname = "{name}"\nudid = "0102030405060708"\n'
                                      'passphrase = "1234"\n\n')
            f.write(f'schema = 1\n\n{first}{others}[web]\nenabled = true\n'
                    f'listen = "127.0.0.1:{self.port}"\n{web}\n')
        environ = {
            'PATH': os.environ['PATH'], 'HOME': home,
            'SVOLDER_ADAPTER': 'hci-none', 'SVOLDER_SYSTEMCTL': f'{home}/no-systemctl',
            'XDG_CONFIG_HOME': f'{home}/config', 'XDG_STATE_HOME': f'{home}/state',
            'XDG_DATA_HOME': f'{home}/data', 'XDG_CACHE_HOME': f'{home}/cache',
            'XDG_RUNTIME_DIR': f'{home}/run', 'SVOLDER_TRANSPORT': 'fake',
            'SVOLDER_FAKE_PROFILE': profile, 'SVOLDER_HOST': host,
        }
        if host == 'fake':
            # the fake computer starts at full volume, so the signal path reads untouched (a check of the
            # computer's own volume starts it lower by setting the variable before it makes a daemon)
            environ['SVOLDER_FAKE_COMPUTER_VOLUME'] = os.environ.get('SVOLDER_FAKE_COMPUTER_VOLUME', '100')
            # `SVOLDER_FAKE_SONG=club` before a check or a look: the test songs in place of the loop
            if os.environ.get('SVOLDER_FAKE_SONG'):
                environ['SVOLDER_FAKE_SONG'] = os.environ['SVOLDER_FAKE_SONG']
        if LIVE_ASSETS:
            environ['SVOLDER_WEB_ASSETS'] = WEB
        if fleet:
            environ['SVOLDER_FAKE_MORE'] = ','.join(f'{p}@{u}' for p, _, u in fleet)
        # the fake takes the first device off the air when this file appears (`drop`)
        self.gone_file = f'{home}/gone'
        environ['SVOLDER_FAKE_GONE_FILE'] = self.gone_file
        # the fake host's player loses its art, or quits, when these files appear (`drop_cover`,
        # `drop_player`)
        self.cover_gone_file = f'{home}/cover-gone'
        self.player_gone_file = f'{home}/player-gone'
        environ['SVOLDER_FAKE_COVER_GONE_FILE'] = self.cover_gone_file
        environ['SVOLDER_FAKE_PLAYER_GONE_FILE'] = self.player_gone_file
        environ['SVOLDER_AUTOEQ_URL'] = NO_AUTOEQ
        environ['SVOLDER_SPEAKERS_URL'] = NO_SPEAKERS
        environ.update(env or {})
        self.log = open(f'{home}/daemon.log', 'w')
        self._cmd = [SVOLDERD, '--socket', f'{home}/run/svolder.sock', '--config',
                     f'{home}/config/svolder/config.toml']
        self._environ = environ
        self.proc = subprocess.Popen(self._cmd, env=environ, stdout=self.log,
                                     stderr=subprocess.STDOUT)
        # stopped at exit even when the rest of this constructor fails
        _live.append(self)
        self.url = f'http://127.0.0.1:{self.port}/'
        for _ in range(100):
            try:
                urllib.request.urlopen(f'{self.url}assets/themes/ember/style.css', timeout=1).read()
                break
            except Exception:
                time.sleep(0.1)
        else:
            with open(f'{home}/daemon.log') as seen:
                tail = seen.read()[-400:]
            self.stop()
            raise RuntimeError(f'daemon did not answer; its log ended: {tail}')
        if blank or not reading:
            return
        # wait for a reading in the device's model: a volume step, or a meter with a fraction
        dev = urllib.request.quote(name)
        for _ in range(100):
            try:
                body = urllib.request.urlopen(f'{self.url}api/v1/devices/{dev}/model').read()
                if re.search(rb'"raw":-?[0-9]', body) or re.search(
                        rb'"meters":\[[^\]]*"fraction":[0-9]', body):
                    break
            except Exception:
                pass
            time.sleep(0.1)

    def write(self, device, control, value):
        """A control write through the web API from the page's own origin."""
        req = urllib.request.Request(
            f'{self.url}api/v1/devices/{urllib.request.quote(device)}/controls/{control}',
            data=json.dumps({'value': value}).encode(), method='POST',
            headers={'Content-Type': 'application/json', 'Origin': self.url.rstrip('/')})
        urllib.request.urlopen(req, timeout=10).read()

    def model(self, device='Gungnir 2'):
        """What the model route reports of `device` now: its device model, as the page reads it."""
        url = f'{self.url}api/v1/devices/{urllib.request.quote(device)}/model'
        return json.load(urllib.request.urlopen(url, timeout=10))['device']

    def post(self, device, path, body):
        """A write through the web API from the page's own origin: `path` under the device's route
        (`eq/mode`, `controls/band1`, ...); the answer's status and JSON."""
        req = urllib.request.Request(
            f'{self.url}api/v1/devices/{urllib.request.quote(device)}/{path}',
            data=json.dumps(body).encode(), method='POST',
            headers={'Content-Type': 'application/json', 'Origin': self.url.rstrip('/')})
        try:
            with urllib.request.urlopen(req, timeout=10) as answer:
                return answer.status, json.load(answer)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')

    def cli(self, *args):
        """The repo-built `svolder` run with this daemon's homes and config (never the installed one):
        its stdout, or the failure's words."""
        run = subprocess.run([SVOLDER, *args], env=self._environ, capture_output=True, text=True, timeout=30)
        return run.stdout if run.returncode == 0 else f'exit {run.returncode}: {run.stderr}'

    def socket(self, request):
        """One request over the daemon's own socket (a client that is no browser: its walks are of
        the origin `socket`), as a JSON line; the response's JSON."""
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(10)
            sock.connect(f'{self.dir}/run/svolder.sock')
            sock.sendall(json.dumps({'id': 1, 'request': request}).encode() + b'\n')
            line = b''
            while not line.endswith(b'\n'):
                chunk = sock.recv(65536)
                if not chunk:
                    break
                line += chunk
        return json.loads(line or b'{}').get('response', {})

    def walk_states(self, wait=1.5):
        """Where each device walk stands, from the page stream's replay (`needs=walk`, as a signed-in
        viewer): `{job: {kind, origin?, step?}}`, the last state of each job it replays (up to 16
        ended ones and the one running)."""
        found = {}
        # curl reads the stream for `wait` seconds and hands over what it got
        run = subprocess.run(['curl', '-sN', '--max-time', str(wait), f'{self.url}api/v1/events?needs=walk'],
                             capture_output=True, text=True, timeout=wait + 10)
        event = None
        for line in run.stdout.splitlines():
            if line.startswith('event:'):
                event = line[6:].strip()
            elif line.startswith('data:') and event == 'walk':
                try:
                    data = json.loads(line[5:])
                except ValueError:
                    continue
                state = data['state']
                payload = state.get('payload') or {}
                found[data['job']] = {'kind': state['kind'], 'origin': payload.get('origin'),
                                      'step': (payload.get('prompt') or {}).get('step'),
                                      'phase': payload.get('phase')}
        return found

    def drop(self):
        """Take the first device off the air now, as a device out of reach: its link is cut and it
        is not heard or reached again (a restart brings it back)."""
        open(self.gone_file, 'w').close()

    def drop_cover(self):
        """The fake host's player loses its cover art now, the track staying (`host='fake'`)."""
        open(self.cover_gone_file, 'w').close()

    def drop_player(self):
        """The fake host's player quits now (`host='fake'`)."""
        open(self.player_gone_file, 'w').close()

    def restart(self):
        """Stop the daemon and start it again on the same port and homes (a reconnect); a device
        that was dropped is on the air again."""
        if os.path.exists(self.gone_file):
            os.remove(self.gone_file)
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except Exception:
            self.proc.kill()
        self.proc = subprocess.Popen(self._cmd, env=self._environ, stdout=self.log,
                                     stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                urllib.request.urlopen(f'{self.url}assets/themes/ember/style.css', timeout=1).read()
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError('daemon did not come back')

    def stop(self):
        if self not in _live:
            return
        _live.remove(self)
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except Exception:
            self.proc.kill()
        self.log.close()
        shutil.rmtree(self.dir, ignore_errors=True)

    close = stop


# Every page of a check opens Void Garden's tracks on their own first scene, the same at every load; a page of the
# user's opens on another one each time. A check of that asks for it in its address (`vg-debug=visit:new`).
FIXED = 'window.__vgVisit = false;'

# ---------------------------------------------------------------- Chromium over CDP

KEYS = {
    'Enter': ('Enter', 'Enter', 13, '\r'), 'Escape': ('Escape', 'Escape', 27, ''),
    'ArrowDown': ('ArrowDown', 'ArrowDown', 40, ''), 'ArrowUp': ('ArrowUp', 'ArrowUp', 38, ''),
    'ArrowLeft': ('ArrowLeft', 'ArrowLeft', 37, ''),
    'ArrowRight': ('ArrowRight', 'ArrowRight', 39, ''),
    'PageUp': ('PageUp', 'PageUp', 33, ''), 'PageDown': ('PageDown', 'PageDown', 34, ''),
    'Home': ('Home', 'Home', 36, ''), 'End': ('End', 'End', 35, ''), 'Tab': ('Tab', 'Tab', 9, ''),
    ' ': (' ', 'Space', 32, ' '), 'm': ('m', 'KeyM', 77, 'm'), '?': ('?', 'Slash', 191, '?'),
    'a': ('a', 'KeyA', 65, 'a'), 'A': ('A', 'KeyA', 65, 'A'), 'q': ('q', 'KeyQ', 81, 'q'), 'v': ('v', 'KeyV', 86, 'v'),
    't': ('t', 'KeyT', 84, 't'), 'T': ('T', 'KeyT', 84, 'T'),
    **{d: (d, f'Digit{d}', 48 + int(d), d) for d in '0123456789'},
}


CALL_S = 900  # seconds one call of Chromium may take: the software renderer beside other checks draws a long case for minutes (at load 60 six checks ran past 60 s)


class Chromium:
    """Headless Chromium driven over CDP with python's websockets."""
    name = 'chromium'

    def __init__(self, size=(1280, 900), reduced=False, block_cookies=False, dpr=1, args=(),
                 touch=False, swiftshader=True):
        import websockets  # noqa: F401
        self.profile = scratch('chromium-')
        if block_cookies:
            os.makedirs(f'{self.profile}/Default', exist_ok=True)
            with open(f'{self.profile}/Default/Preferences', 'w') as f:
                json.dump({'profile': {'default_content_setting_values': {'cookies': 2}}}, f)
        self.proc = subprocess.Popen(
            [CHROMIUM, '--headless', '--remote-debugging-port=0',
             f'--user-data-dir={self.profile}', '--no-first-run', '--no-default-browser-check',
             '--hide-scrollbars',
             f'--window-size={size[0]},{size[1]}',
             # Chromium 159 (snap rev 3614) gives headless no software WebGL2 unless asked; the checks that
             # want none (no_webgl.py) pass swiftshader=False
             *(['--enable-unsafe-swiftshader'] if swiftshader else []), *args, 'about:blank'],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        # From here close() can reap the process, so an exit (or a TERM) while the port is awaited,
        # or a failure while it connects, leaves nothing behind.
        self.size, self.reduced, self.dpr, self.touch = size, reduced, dpr, touch
        self.errors = []
        self.warnings = []
        _live.append(self)
        try:
            port_file = f'{self.profile}/DevToolsActivePort'
            for _ in range(200):
                if os.path.exists(port_file) and open(port_file).read().count('\n') >= 1:
                    break
                time.sleep(0.1)
            self.port = int(open(port_file).read().split('\n')[0])
            self.loop = asyncio.new_event_loop()
            self.loop.run_until_complete(self._connect())
        except BaseException:
            self.close()
            raise

    async def _connect(self):
        import websockets
        for _ in range(100):
            try:
                pages = json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json'))
                page = next(p for p in pages if p['type'] == 'page')
                break
            except Exception:
                await asyncio.sleep(0.1)
        self.ws = await websockets.connect(page['webSocketDebuggerUrl'], max_size=None)
        self.next_id = 0
        self.waiting = {}
        self.events = []
        self.reader = asyncio.ensure_future(self._read())
        for domain in ('Page', 'Runtime', 'Log', 'Network'):
            await self._send(f'{domain}.enable')
        await self._send('Page.addScriptToEvaluateOnNewDocument', {'source': FIXED})
        await self._apply_metrics()

    async def _apply_metrics(self):
        await self._send('Emulation.setDeviceMetricsOverride', {
            'width': self.size[0], 'height': self.size[1],
            'deviceScaleFactor': self.dpr, 'mobile': self.touch})
        await self._send('Emulation.setTouchEmulationEnabled',
                         {'enabled': True, 'maxTouchPoints': 5} if self.touch
                         else {'enabled': False})
        await self._send('Emulation.setEmulatedMedia', {
            'features': [{'name': 'prefers-reduced-motion',
                          'value': 'reduce' if self.reduced else 'no-preference'}]})

    async def _read(self):
        async for raw in self.ws:
            msg = json.loads(raw)
            if 'id' in msg:
                fut = self.waiting.pop(msg['id'], None)
                # a reply after its caller gave up (a timeout cancels the future) is dropped
                if fut and not fut.done():
                    fut.set_result(msg)
            else:
                self.events.append(msg)
                m, p = msg['method'], msg.get('params', {})
                if m == 'Network.requestWillBeSent':
                    _note_loaded('chromium', [p['request']['url']])
                elif m == 'Runtime.exceptionThrown':
                    d = p['exceptionDetails']
                    self.errors.append('exception: ' + (d.get('exception', {}).get('description')
                                                        or d.get('text', '')))
                elif m == 'Log.entryAdded' and p['entry']['level'] == 'error':
                    self.errors.append(
                        'log: ' + p['entry']['text'] + ' ' + p['entry'].get('url', ''),
                    )
                elif m == 'Log.entryAdded' and p['entry']['level'] == 'warning':
                    self.warnings.append(p['entry']['text'])
                elif m == 'Runtime.consoleAPICalled' and p['type'] == 'warning':
                    self.warnings.append(json.dumps(p['args'])[:300])
                elif m == 'Runtime.consoleAPICalled' and p['type'] == 'error':
                    self.errors.append('console.error: ' + json.dumps(p['args'])[:200])

    async def _send(self, method, params=None, limit=CALL_S):
        self.next_id += 1
        fut = self.loop.create_future()
        self.waiting[self.next_id] = fut
        await self.ws.send(
            json.dumps({'id': self.next_id, 'method': method, 'params': params or {}}),
        )
        msg = await asyncio.wait_for(fut, limit)
        if 'error' in msg:
            raise RuntimeError(f'{method}: {msg["error"]}')
        return msg.get('result', {})

    def send(self, method, params=None):
        return self.loop.run_until_complete(self._send(method, params))

    def page(self, expression):
        """An expression's value in the page's own realm (see Firefox.page)."""
        return self.ev(expression)

    def preload(self, source):
        """Run `source` (statements) in every page from now on, before the page's own scripts."""
        self.send('Page.addScriptToEvaluateOnNewDocument', {'source': source})

    def goto(self, url, settle=0.8):
        self.events.clear()
        self.send('Page.navigate', {'url': url})
        for _ in range(200):
            self.loop.run_until_complete(asyncio.sleep(0.1))
            if any(e['method'] == 'Page.loadEventFired' for e in self.events):
                break
        self.sleep(settle)

    def sleep(self, secs):
        self.loop.run_until_complete(asyncio.sleep(secs))

    def ev(self, expression):
        r = self.send('Runtime.evaluate', {'expression': expression, 'returnByValue': True,
                                          'awaitPromise': True})
        if 'exceptionDetails' in r:
            raise RuntimeError(r['exceptionDetails'])
        return r['result'].get('value')

    def press(self, name):
        key, code, vk, text = KEYS[name]
        base = {'key': key, 'code': code, 'windowsVirtualKeyCode': vk, 'nativeVirtualKeyCode': vk}
        self.send('Input.dispatchKeyEvent', {**base, 'type': 'keyDown' if not text else 'keyDown',
                                             **({'text': text} if text else {})})
        self.send('Input.dispatchKeyEvent', {**base, 'type': 'keyUp'})
        self.sleep(0.15)

    def click(self, x, y, held=0.0):
        """A click of the left button, which stays down for `held` seconds."""
        for kind in ('mouseMoved', 'mousePressed', 'mouseReleased'):
            if kind == 'mouseReleased' and held:
                self.sleep(held)
            self.send('Input.dispatchMouseEvent', {'type': kind, 'x': x, 'y': y,
                                                   'button': 'left', 'clickCount': 1})
        self.sleep(0.2)

    def drag(self, x0, y0, x1, y1):
        """Press the left button at one point, move, and let go at another."""
        mouse = lambda kind, x, y, **more: self.send('Input.dispatchMouseEvent', {
            'type': kind, 'x': x, 'y': y, 'button': 'left', **more})
        mouse('mouseMoved', x0, y0, button='none')
        mouse('mousePressed', x0, y0, buttons=1, clickCount=1)
        mouse('mouseMoved', (x0 + x1) / 2, (y0 + y1) / 2, buttons=1)
        mouse('mouseMoved', x1, y1, buttons=1)
        mouse('mouseReleased', x1, y1, clickCount=1)
        self.sleep(0.2)

    def wheel(self, x, y, dy):
        """Turn the wheel by `dy` px with the pointer at a point."""
        self.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': x, 'y': y})
        self.send('Input.dispatchMouseEvent', {'type': 'mouseWheel', 'x': x, 'y': y,
                                               'deltaX': 0, 'deltaY': dy})
        self.sleep(0.4)

    def resize(self, w, h):
        self.size = (w, h)
        self.loop.run_until_complete(self._apply_metrics())
        self.sleep(0.4)

    def shot(self):
        r = self.send('Page.captureScreenshot', {'format': 'png'})
        return base64.b64decode(r['data'])

    def close(self):
        if self not in _live:
            return
        # Taken off _live only once the process is reaped: a TERM during the close leaves it for the
        # exit handler to find.
        try:
            # five seconds: a reader that a TERM broke never answers the closing handshake
            self.loop.run_until_complete(asyncio.wait_for(self.ws.close(), 5))
        except Exception:
            pass
        _write_loaded()
        reap(self.proc)
        kill_using(self.profile)
        if self in _live:
            _live.remove(self)
        remove_tree(self.profile)


# ---------------------------------------------------------------- Firefox over geckodriver

WD_KEYS = {
    'Enter': '', 'Escape': '', 'ArrowDown': '', 'ArrowUp': '',
    'ArrowLeft': '', 'ArrowRight': '', 'Home': '', 'End': '',
    'PageUp': '', 'PageDown': '',
    'Tab': '', ' ': ' ', 'm': 'm', '?': '?', 'a': 'a', 'A': 'A', 'q': 'q', 'v': 'v',
    't': 't', 'T': 'T',
    **{d: d for d in '0123456789'},
}


def software_gpu_env():
    """The environment that keeps Firefox off the machine's GPU: lavapipe (the mesa snap's Vulkan
    software driver, found under the snap's current revision, since the snap cannot see the host's
    /usr/share/vulkan) for WebGPU, and llvmpipe for WebGL2. Raises when no lavapipe ICD is found,
    rather than letting Firefox fall back on the real GPU."""
    import glob
    found = sorted(glob.glob('/snap/mesa-*/current/mesa-*/usr/share/vulkan/icd.d/lvp_icd.json'))
    if not found:
        raise RuntimeError('no software Vulkan driver (lavapipe, lvp_icd.json) under /snap/mesa-*/current: '
                           'the Firefox checks must never run on the real GPU; install the mesa snap')
    return {'VK_ICD_FILENAMES': found[-1], 'VK_DRIVER_FILES': found[-1], 'LIBGL_ALWAYS_SOFTWARE': '1'}


BIDI_S = 180  # seconds one BiDi command of Firefox may take


def bidi(url, method, params, limit=BIDI_S):
    """The result of one WebDriver BiDi command. A Firefox that stops answering fails its check after `limit` seconds
    instead of holding it: the runner then runs that check again."""
    import websockets

    async def go():
        async with websockets.connect(url, max_size=None) as ws:
            await ws.send(json.dumps({'id': 1, 'method': method, 'params': params}))
            return json.loads(await ws.recv())

    async def limited():
        return await asyncio.wait_for(go(), limit)
    try:
        reply = asyncio.run(limited())
    except TimeoutError:
        raise RuntimeError(f'firefox gave no answer to {method} in {limit} s') from None
    if reply.get('type') == 'error':
        raise RuntimeError(json.dumps(reply)[:400])
    return reply['result']


class Firefox:
    """Headless Firefox through geckodriver, plain W3C WebDriver over HTTP. Page errors: a
    collector installed as a BiDi preload script, so it sees errors from the first script on."""
    name = 'firefox'

    def __init__(self, size=(1280, 900), reduced=False, block_storage=False, dpr=1, extra_prefs=()):
        self.profile = scratch('firefox-')
        # `size` is in CSS pixels; headless Firefox will not make a window under 500 px wide, so
        # the viewport is set through WebDriver BiDi (browsingContext.setViewport)
        self.dpr = dpr
        # overlay scrollbars, as a phone has (Chromium gets --hide-scrollbars)
        prefs = ['user_pref("ui.useOverlayScrollbars", 1);',
                 'user_pref("widget.gtk.overlay-scrollbars.enabled", true);']
        if reduced:
            prefs.append('user_pref("ui.prefersReducedMotion", 1);')
        prefs.extend(extra_prefs)
        if block_storage:
            prefs.append('user_pref("dom.storage.enabled", false);')
        with open(f'{self.profile}/user.js', 'w') as f:
            f.write('\n'.join(prefs) + '\n')
        self.gport = free_port()
        # its BiDi websocket port is its own too (the default, 9222, is one for the whole machine);
        # 0 lets the browser pick a free one and report it in the session's webSocketUrl (this needs
        # a geckodriver that reports the real port there, as 0.37 does): a port
        # chosen here and bound later can be taken meanwhile (the log named
        # NS_ERROR_SOCKET_ADDRESS_IN_USE, and the connection then met whoever held it)
        # geckodriver's (and so the browser's) own messages go to a file in the profile, printed
        # when the session or its first BiDi call fails
        self.gd_log = f'{self.profile}/geckodriver.log'
        with open(self.gd_log, 'w') as log:
            self.gd = subprocess.Popen([GECKODRIVER, '--port', str(self.gport),
                                        '--websocket-port', '0'],
                                       stdout=log, stderr=subprocess.STDOUT,
                                       env={**os.environ, **software_gpu_env()},
                                       start_new_session=True)
        # From here close() can reap geckodriver and the profile's Firefox, so a failure while the
        # session is made (or the BiDi socket opened) leaves nothing behind.
        self.sid = None
        self.errors = []
        _live.append(self)
        for _ in range(100):
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{self.gport}/status', timeout=1)
                break
            except Exception:
                time.sleep(0.1)
        try:
            r = self._post('/session', {'capabilities': {'alwaysMatch': {
                'browserName': 'firefox', 'webSocketUrl': True,
                'moz:firefoxOptions': {'args': ['-headless', '-profile', self.profile]}}}},
                session=False)
            self.sid = r['value']['sessionId']
            self.bidi_url = r['value']['capabilities']['webSocketUrl']
            self.size = size
            self._viewport(*size)
            self._preload()
        except Exception:
            self._report_start_failure()
            raise
        try:
            # a session that turns webgl off on purpose (the `none` tier) has nothing to check
            if not any('webgl.disabled' in p and 'true' in p for p in extra_prefs):
                self._require_webgl2()
        except Exception:
            self.close()
            raise

    def _require_webgl2(self):
        """Fail at once, with the cause, when a page gets no webgl2 context. Headless snap Firefox
        gets none when the shell has no desktop session named (a login over SSH has no
        WAYLAND_DISPLAY); every later Firefox cell would then die far from the cause."""
        try:
            ok = self.ev("!!document.createElement('canvas').getContext('webgl2')")
        except Exception as e:
            ok = f'script error {e}'
        if ok is True:
            return
        raise RuntimeError(
            'firefox got no webgl2 context '
            f'(WAYLAND_DISPLAY={os.environ.get("WAYLAND_DISPLAY")!r}, '
            f'XDG_SESSION_TYPE={os.environ.get("XDG_SESSION_TYPE")!r}): run through capped.sh '
            'or set WAYLAND_DISPLAY=wayland-0')

    def _report_start_failure(self):
        """Print the tail of geckodriver's log and whether the browser is still there."""
        try:
            with open(self.gd_log) as f:
                tail = f.read()[-1500:]
        except OSError:
            tail = '(no log)'
        alive = self.gd.poll() is None
        print(f'firefox did not start: geckodriver {"running" if alive else "gone"}; its log ended:\n'
              f'{tail}', file=sys.stderr, flush=True)

    def _post(self, path, body=None, session=True, method='POST'):
        url = f'http://127.0.0.1:{self.gport}' + (f'/session/{self.sid}' if session else '') + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data,
                                     method=method, headers={'Content-Type': 'application/json'})
        try:
            return json.load(urllib.request.urlopen(req, timeout=120))
        except urllib.error.HTTPError as e:
            raise RuntimeError(e.read().decode()[:500])

    def _preload(self):
        """Install the error collector as a WebDriver BiDi preload script (script.addPreloadScript),
        so it runs before the first script of every page from now on."""
        # pagehide keeps the page's resource entries in sessionStorage, so a page that navigates
        # itself (a reload, a link) does not lose them: _harvest reads them back
        self.preload(FIXED + "performance.setResourceTimingBufferSize(5000); window.__errs = [];"
                     " addEventListener('pagehide', () => { try {"
                     " const k = '__svolder_loaded';"
                     " const s = new Set(JSON.parse(sessionStorage.getItem(k) || '[]'));"
                     " performance.getEntriesByType('resource').forEach(e => s.add(e.name));"
                     " s.add(location.href); sessionStorage.setItem(k, JSON.stringify([...s]));"
                     " } catch (e) {} });"
                     " addEventListener('error', e => window.__errs.push('error: ' + e.message));"
                     " addEventListener('unhandledrejection',"
                     " e => window.__errs.push('rejection: ' + e.reason));")

    def preload(self, source):
        """Run `source` (statements) in every page from now on, before the page's own scripts
        (WebDriver BiDi, script.addPreloadScript)."""
        bidi(self.bidi_url, 'script.addPreloadScript', {'functionDeclaration': '() => { ' + source + ' }'})

    def _harvest(self):
        """Note what the page has loaded so far (the resource timing entries of its document)."""
        try:
            _note_loaded('firefox', self.ev(
                'performance.getEntriesByType("resource").map(e => e.name).concat([location.href],'
                ' JSON.parse(sessionStorage.getItem("__svolder_loaded") || "[]"))'))
        except Exception:
            pass

    def goto(self, url, settle=0.8):
        self._harvest()
        self._post('/url', {'url': url})
        self.sleep(settle)

    def _context(self):
        return json.load(urllib.request.urlopen(
            f'http://127.0.0.1:{self.gport}/session/{self.sid}/window', timeout=120))['value']

    def _viewport(self, w, h):
        """Set the page's viewport (CSS pixels) over WebDriver BiDi."""
        bidi(self.bidi_url, 'browsingContext.setViewport',
             {'context': self._context(), 'viewport': {'width': w, 'height': h}, 'devicePixelRatio': self.dpr})

    def sleep(self, secs):
        time.sleep(secs)

    def ev(self, expression):
        v = self._post('/execute/sync', {'script': f'return ({expression});', 'args': []})['value']
        return v

    def page(self, expression):
        """An expression's value in the page's own realm. WebDriver scripts run in a sandbox with
        module maps of their own, so a module the page itself imported is reached through
        WebDriver BiDi (script.evaluate in the page's realm, the value passed as JSON)."""
        wrapped = (f'Promise.resolve({expression}).then('
                   f'(v) => JSON.stringify(v === undefined ? null : v))')
        done = bidi(self.bidi_url, 'script.evaluate', {
            'expression': wrapped, 'target': {'context': self._context()}, 'awaitPromise': True,
            'resultOwnership': 'none'})
        if done.get('type') != 'success':
            raise RuntimeError(json.dumps(done)[:400])
        return json.loads(done['result']['value'])

    def collect_errors(self):
        try:
            self.errors += self.ev('window.__errs') or []
            self.ev('window.__errs = []')
        except Exception:
            pass
        return self.errors

    def press(self, name):
        k = WD_KEYS[name]
        self._post('/actions', {'actions': [{'type': 'key', 'id': 'kb', 'actions': [
            {'type': 'keyDown', 'value': k}, {'type': 'keyUp', 'value': k}]}]})
        self.sleep(0.15)

    def click(self, x, y, held=0.0):
        """A click of the left button, which stays down for `held` seconds."""
        self._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse',
                                             'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
            {'type': 'pointerDown', 'button': 0}, {'type': 'pause', 'duration': int(held * 1000)},
            {'type': 'pointerUp', 'button': 0}]}]})
        self.sleep(0.2)

    def drag(self, x0, y0, x1, y1):
        """Press the left button at one point, move, and let go at another."""
        at = lambda x, y, ms: {'type': 'pointerMove', 'duration': ms, 'origin': 'viewport',
                               'x': int(x), 'y': int(y)}
        self._post('/actions', {'actions': [{'type': 'pointer', 'id': 'mouse',
                                             'parameters': {'pointerType': 'mouse'}, 'actions': [
            at(x0, y0, 0), {'type': 'pointerDown', 'button': 0},
            at((x0 + x1) / 2, (y0 + y1) / 2, 60), at(x1, y1, 60),
            {'type': 'pointerUp', 'button': 0}]}]})
        self.sleep(0.2)

    def wheel(self, x, y, dy):
        """Turn the wheel by `dy` px with the pointer at a point."""
        self._post('/actions', {'actions': [{'type': 'wheel', 'id': 'wheel', 'actions': [
            {'type': 'scroll', 'origin': 'viewport', 'x': int(x), 'y': int(y),
             'deltaX': 0, 'deltaY': int(dy), 'duration': 0}]}]})
        self.sleep(0.4)

    def resize(self, w, h):
        self.size = (w, h)
        self._viewport(w, h)
        self.sleep(0.4)

    def shot(self):
        url = f'http://127.0.0.1:{self.gport}/session/{self.sid}/screenshot'
        return base64.b64decode(json.load(urllib.request.urlopen(url))['value'])

    def close(self):
        if self not in _live:
            return
        if self.sid is not None:
            self._harvest()
            _write_loaded()
            try:
                self._post('', method='DELETE')
            except Exception:
                pass
        reap(self.gd)
        kill_using(self.profile)
        if self in _live:
            _live.remove(self)
        remove_tree(self.profile)


def volume_gestures(posts):
    """What the hand did to a device's volume, from the `posts` a check recorded (`[url, body, ...]`): each
    gesture once and in its order, as `(does, *rest)` of the first post that carried it. A post carries again
    what the page has no answer for, and numbers say which those are."""
    seen, out = set(), []
    for url, body, *rest in posts or []:
        if not (url.endswith('/volume/gestures') and body):
            continue
        said = json.loads(body)
        for does in said['gestures']:
            number = (said['from'], does.pop('n'))
            if number not in seen:
                seen.add(number)
                out.append((does, *rest))
    return out


def pressed(by):
    """The gesture of a press of `by` steps."""
    return {'do': 'press', 'by': by}


def center(b, selector):
    """The viewport centre of an element, from the page."""
    r = b.ev(f"(() => {{ const r = document.querySelector({json.dumps(selector)})"
             f".getBoundingClientRect();"
             f" return [r.left + r.width / 2, r.top + r.height / 2]; }})()")
    return r


if __name__ == '__main__' and '--self-test' in sys.argv:
    # a reply that comes after its caller's timeout must not stop the reader
    class _Ws:
        def __init__(self, raws):
            self.raws = raws

        def __aiter__(self):
            return self._gen()

        async def _gen(self):
            for raw in self.raws:
                yield raw

    async def _late_reply():
        b = Chromium.__new__(Chromium)
        b.events = []
        loop = asyncio.get_running_loop()
        late, live = loop.create_future(), loop.create_future()
        b.waiting = {1: late, 2: live}
        late.cancel()
        b.ws = _Ws([json.dumps({'id': 1, 'result': {}}), json.dumps({'id': 2, 'result': {'ok': 1}})])
        await b._read()
        assert live.result() == {'id': 2, 'result': {'ok': 1}}, 'the reader goes on after a late reply'

    asyncio.run(_late_reply())

    # a browser that stops answering fails the check that waits for it, which is then run again
    class _Silent:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            pass

        async def send(self, _):
            pass

        async def recv(self):
            await asyncio.Event().wait()

    async def _unanswered():
        b = Chromium.__new__(Chromium)
        b.loop, b.next_id, b.waiting, b.ws = asyncio.get_running_loop(), 0, {}, _Silent()
        try:
            await asyncio.wait_for(b._send('Runtime.evaluate', limit=0.05), 5)
            raise AssertionError('a silent Chromium gave an answer')
        except TimeoutError:
            assert b.next_id == 1

    asyncio.run(_unanswered())

    sys.modules['websockets'] = type('websockets', (), {'connect': lambda *_, **__: _Silent()})
    try:
        bidi('ws://nowhere', 'script.evaluate', {}, limit=0.05)
        raise AssertionError('a silent browser gave an answer')
    except RuntimeError as e:
        assert 'script.evaluate' in str(e), e
    print('common.py self-test: ok')
