# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""What the tools that hold two web trees against each other share (vg_edges.py, vg_review.py): the older tree taken
from a commit, the daemon and browsers of one tree, and how a still of the theme is made ready. Not run by itself;
imported after the tool has read its arguments."""
import asyncio
import base64
import io
import os
import re
import subprocess
import sys
import tarfile
import urllib.error
import urllib.request

import common
from tally import BOOT

DRIVER = '__core.theme.driver'
KEEP = ("try { localStorage.setItem('svolder.theme.voidgarden.fade-after', '600');"
        " localStorage.setItem('svolder.theme.voidgarden.motion', '\"full\"'); } catch (e) {}")
FLAGS = {'webgl2': [], 'webgpu': ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
                                  '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']}
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (!e.contains(c)) e.style.visibility = 'hidden';
  return 1; })()"""
MIME = {'.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json'}


def dims(text):
    w, _, h = text.partition('x')
    return int(w), int(h)


def extract_base(git, ref, dest):
    """`bins/svolderd/web` of `ref`, as a web dir under dest."""
    data = subprocess.run(['git', '-C', git, 'archive', ref, 'bins/svolderd/web'], check=True,
                          stdout=subprocess.PIPE).stdout
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(dest, filter='data')
    return os.path.join(dest, 'bins/svolderd/web')


class _Events(list):
    """The browser's event list; a paused request for a file the daemon does not list is answered from the tree."""

    def __init__(self, tree, browser):
        super().__init__()
        self.tree, self.browser = tree, browser

    def append(self, msg):
        super().append(msg)
        if msg['method'] == 'Fetch.requestPaused':
            asyncio.ensure_future(self.tree.fulfil(self.browser, msg['params']), loop=self.browser.loop)


class Tree:
    """One web dir served by its own fake daemon (player `host`), with one browser per (size, tier) opened on demand. A
    tool's own subclass says how a still is opened.

    A daemon serves only the files its own build lists, so the tip's daemon answers 404 for a file an older tree still
    has (a module the tip renamed away) and the older page then falls back to another theme. Every such file is
    answered to the browser from the tree itself (a CDP Fetch fulfil, only for those urls), and said on stdout."""

    def __init__(self, web, label, host):
        common.WEB = web
        self.web, self.label = web, label
        self.d = common.Daemon('gungnir2-v2', host=host)
        self.browsers = {}
        self.filled = self.unserved()
        if self.filled:
            print(f'{label}: the daemon does not list {len(self.filled)} file(s) this tree has, answered from the tree: '
                  + ', '.join(sorted(self.filled)), flush=True)

    def unserved(self):
        """Files of the tree (js, css, json below its top folder) the daemon answers 404 for: {url path: file}."""
        out = {}
        for dp, _, names in os.walk(self.web):
            for n in names:
                path = os.path.join(dp, n)
                rel = os.path.relpath(path, self.web)
                if os.path.dirname(rel) == '' or os.path.splitext(n)[1] not in MIME:
                    continue
                try:
                    urllib.request.urlopen(f'{self.d.url}assets/{rel}').read()
                except urllib.error.HTTPError as e:
                    if e.code == 404:
                        out[f'/assets/{rel}'] = path
        return out

    async def fulfil(self, b, params):
        path = self.filled.get(re.sub(r'^https?://[^/]+', '', params['request']['url']).split('?')[0])
        if path is None:
            return
        with open(path, 'rb') as f:
            body = base64.b64encode(f.read()).decode()
        mime = MIME[os.path.splitext(path)[1]]
        await b._send('Fetch.fulfillRequest', {
            'requestId': params['requestId'], 'responseCode': 200, 'body': body,
            'responseHeaders': [{'name': 'Content-Type', 'value': f'{mime}; charset=utf-8'},
                                {'name': 'Cache-Control', 'value': 'no-store'}]})

    def browser(self, size, tier):
        key = (size, tier)
        if key not in self.browsers:
            b = common.Chromium(size=size, args=FLAGS[tier])
            b.preload(KEEP)
            if self.filled:
                b.events = _Events(self, b)
                b.send('Fetch.enable', {'patterns': [
                    {'urlPattern': f'*{u}*', 'requestStage': 'Request'} for u in self.filled]})
            self.browsers[key] = b
        return self.browsers[key]

    def close(self):
        for b in self.browsers.values():
            try:
                b.close()
            except Exception as e:
                print(f'browser close failed: {e}', file=sys.stderr)
        try:
            self.d.stop()
        except Exception as e:
            print(f'daemon stop failed: {e}', file=sys.stderr)
