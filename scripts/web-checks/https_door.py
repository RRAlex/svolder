# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The web page over https beside http, as a person meets it, on a daemon with svolder's own
certificate: the browser warns, they go on, sign in with the token, see the page follow a change
made elsewhere, sign out, and the plain page beside it stays signed in.
  https_warns_before_anything        the browser's own warning comes first
  https_sign_in_offers_the_file      past it, the sign-in page, with the file a phone can trust (not
                                     on the plain page)
  https_signs_in                     the token signs in, and the page mounts
  https_follows_a_change             a mute made over the socket shows without a reload
  http_wants_its_own_sign_in         the https sign-in opens nothing on http, and signing in there
                                     keeps both
  https_signs_out_and_http_stays     Sign out on https leaves the plain page signed in and live
  the_saved_file_ends_the_warning    a browser told to trust what `svolder web certificate --save`
                                     writes opens the page without a warning
Usage: python3 https_door.py chromium|firefox"""
import hashlib
import json
import shutil
import socket
import sqlite3
import ssl
import sys
import time

import common
from tally import BOOT, check, done, poller

browser = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
poll = poller(10.0, 0.2)
# what the knob reads; muted it says minus infinity
BIG = "document.querySelector('sv-knob .big')?.textContent ?? ''"
MUTED = '\u2212\u221edB'
SIGNIN = """(() => ({ form: !!document.querySelector('#token-form'),
  file: !!document.querySelector('a[href="svolder.crt"]'), path: location.protocol }))()"""
# every element and shadow root of a Firefox warning page, for its buttons
DEEP = """(() => { const out = []; const walk = (root) => { for (const e of root.querySelectorAll('*')) {
  out.push(e); const s = e.openOrClosedShadowRoot ?? e.shadowRoot; if (s) walk(s); } };
  walk(document); return out; })()"""


def listening(port):
    """Whether something shakes hands as TLS on `port`."""
    context = ssl.create_default_context()
    context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=1) as raw:
            with context.wrap_socket(raw, server_hostname='127.0.0.1'):
                return True
    except OSError:
        return False


def make():
    return common.Chromium(size=(1280, 800)) if browser == 'chromium' else common.Firefox(size=(1280, 800))


def visit(b, url):
    """Go to `url`; Firefox reports a certificate warning as a failed navigation."""
    try:
        b.goto(url, settle=1.2)
    except RuntimeError as e:
        if 'certificate' not in str(e).lower():
            raise
        b.sleep(1.2)


def warned(b):
    if browser == 'chromium':
        return bool(b.ev("!!document.querySelector('#proceed-link')"))
    return b.ev('document.documentURI').startswith('about:certerror')


def press(b, *ids):
    """Click the first shown element of a Firefox warning page with one of `ids`."""
    return b.ev(f"""(() => {{ const e = {DEEP}.find((e) => {json.dumps(list(ids))}.includes(e.id)
      && e.checkVisibility?.() && !e.disabled); if (!e) return false; e.click(); return true; }})()""")


def go_on(b):
    """The person's way past the warning."""
    if browser == 'chromium':
        b.ev("document.querySelector('#details-button').click()")
        b.ev("document.querySelector('#proceed-link').click()")
    else:
        poll(lambda: press(b, 'advanced-button', 'advancedButton'))
        # the button stays grey for a moment after it is shown
        poll(lambda: press(b, 'exception-button', 'exceptionDialogButton'), 15.0)

    def past():
        b.sleep(0.2)
        try:
            return not warned(b) and b.ev('document.readyState') == 'complete'
        except Exception:
            return False
    return poll(past)


def sign_in_page(b):
    """What the sign-in page holds once it stands, else None."""
    def read():
        try:
            found = b.ev(SIGNIN)
            return found if found['form'] else None
        except Exception:
            # the page is on its way somewhere
            return None
    return poll(read)


def sign_in(b, token):
    b.ev(f"""(() => {{ document.querySelector('#token').value = {json.dumps(token)};
      document.querySelector('#token-form button[type=submit]').click(); return 1; }})()""")


def mounted(b):
    """The theme's id once the page stands, else None."""
    def read():
        try:
            return b.ev("!!document.querySelector('#screen')") and b.page(BOOT)
        except Exception:
            return None
    return poll(read)


def shows(b, muted):
    return poll(lambda: (lambda big: big != '' and (big == MUTED) == muted)(b.ev(BIG)))


def errors(b):
    seen = b.errors if browser == 'chromium' else b.collect_errors()
    return [e for e in seen if 'favicon' not in e]


def trusting_firefox(pem):
    """A Firefox whose own certificate store trusts `pem` for websites."""
    start = common.subprocess.Popen
    # geckodriver lets a session reach the browser's own store only when asked at its start
    common.subprocess.Popen = lambda cmd, **kw: start([*cmd, '--allow-system-access'], **kw)
    try:
        b = make()
    finally:
        common.subprocess.Popen = start
    der = ''.join(line for line in pem.splitlines() if not line.startswith('-----'))
    b._post('/moz/context', {'context': 'chrome'})
    b._post('/execute/sync', {'script': "Cc['@mozilla.org/security/x509certdb;1'].getService(Ci.nsIX509CertDB)"
                                        ".addCertFromBase64(arguments[0], 'CT,,');", 'args': [der]})
    b._post('/moz/context', {'context': 'content'})
    return b


def trusting_chromium(pem, url):
    """A Chromium whose profile trusts `pem`: a row in the profile's certificate store, as its
    certificate settings write it (the trust field says "trusted anchor")."""
    der = ssl.PEM_cert_to_DER_cert(pem)
    first = make()
    first.goto(url)
    kept = common.scratch('trusted-')
    first.sleep(1.0)
    shutil.copytree(first.profile, kept, dirs_exist_ok=True, symlinks=True,
                    ignore=shutil.ignore_patterns('Singleton*', 'DevToolsActivePort'))
    first.close()
    db = sqlite3.connect(f'{kept}/Default/ServerCertificate')
    with db:
        db.execute('insert or replace into certificates (sha256hash_hex, der_cert, trust_settings)'
                   ' values (?, ?, ?)', (hashlib.sha256(der).hexdigest(), der, bytes([0x0a, 0x02, 0x08, 3])))
    db.close()
    scratch = common.scratch

    def once(prefix):
        common.scratch = scratch
        return kept
    common.scratch = once
    return make()


def trusting(d, secure):
    saved = f'{d.dir}/svolder.crt'
    said = d.cli('web', 'certificate', '--save', saved)
    try:
        with open(saved) as f:
            pem = f.read()
    except OSError:
        check('the_saved_file_ends_the_warning: `web certificate --save` writes it', False, said)
        return
    check('the_saved_file_ends_the_warning: the file holds one certificate and no key',
          pem.count('BEGIN CERTIFICATE') == 1 and 'KEY' not in pem, said)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_verify_locations(cadata=pem)
    check('the_saved_file_ends_the_warning: it is a certificate authority\'s, as a phone installs it',
          context.cert_store_stats()['x509_ca'] == 1, context.cert_store_stats())
    b = trusting_firefox(pem) if browser == 'firefox' else trusting_chromium(pem, secure)
    try:
        visit(b, secure)
        check('the_saved_file_ends_the_warning: no warning, the sign-in page at once',
              not warned(b) and sign_in_page(b), b.ev('document.title'))
    finally:
        b.close()


https_port = common.free_port()
d = common.Daemon('gungnir2-v2', host='fake', reading=False,
                  web=f'https = true\nhttps_listen = "127.0.0.1:{https_port}"')
b = make()
try:
    token = d.cli('web', 'token').strip()
    secure = f'https://127.0.0.1:{https_port}/'
    query = '?theme=ember&effects=off'
    up = poll(lambda: listening(https_port))
    check('https serves beside the plain page', up, d.cli('daemon', 'status'))

    visit(b, secure)
    check('https_warns_before_anything: the browser warns', warned(b))
    check('https_warns_before_anything: and it can be passed', go_on(b))
    if browser == 'chromium':
        # the warning's own complaints are not the page's
        b.errors.clear()
    over = sign_in_page(b)
    check('https_sign_in_offers_the_file: the sign-in page over https, with svolder.crt',
          over and over['file'] and over['path'] == 'https:', over)

    sign_in(b, token)
    check('https_signs_in: the page mounts', mounted(b) == 'ember' and b.ev('location.protocol') == 'https:')
    visit(b, secure + query)
    check('https_signs_in: and stays signed in', mounted(b) == 'ember')

    d.cli('--transport', 'daemon', 'set', 'mute', 'off')
    before = shows(b, False)
    said = d.cli('--transport', 'daemon', 'set', 'mute', 'on')
    check('https_follows_a_change: a mute made over the socket shows on the open page',
          before and shows(b, True), said)
    d.cli('--transport', 'daemon', 'set', 'mute', 'off')
    check('https_follows_a_change: and its end too', shows(b, False))
    check('  no page error over https', errors(b) == [], errors(b)[:3])

    visit(b, d.url + query)
    plain = sign_in_page(b)
    check('http_wants_its_own_sign_in: the plain page shows its sign-in, without the file and with no warning',
          plain and not plain['file'] and plain['path'] == 'http:', plain)
    sign_in(b, token)
    check('http_wants_its_own_sign_in: signing in there mounts it', mounted(b) == 'ember')
    visit(b, secure + query)
    check('http_wants_its_own_sign_in: https is still signed in', mounted(b) == 'ember' and not warned(b))

    check('https_signs_out_and_http_stays: Sign out is there',
          poll(lambda: b.ev("(() => { const s = document.querySelector('#sign-out'); if (!s) return false;"
                            " s.click(); return true; })()")))
    out = sign_in_page(b)
    check('https_signs_out_and_http_stays: https asks to sign in again', out and out['path'] == 'https:', out)
    visit(b, secure + query)
    check('https_signs_out_and_http_stays: and still does on the next visit', sign_in_page(b))
    visit(b, d.url + query)
    check('https_signs_out_and_http_stays: the plain page is still signed in', mounted(b) == 'ember')
    d.cli('--transport', 'daemon', 'set', 'mute', 'on')
    check('https_signs_out_and_http_stays: and still follows the device', shows(b, True))
    b.close()
    trusting(d, secure)
finally:
    b.close()
    d.stop()

done(f'https_door.py {browser}')
