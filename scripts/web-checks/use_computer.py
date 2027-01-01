# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""`Use this computer` on the card of a device that cannot be used: the case each theme's own check runs
while its card is on show (voidgarden_states, nightdrive_states, signal_theme, paper, ember_link). It is
not a check of its own. The page stays on the device's side when it returns."""
import time

SIDE = '__core.computer.side()'
REC = """(() => { window.__sent = []; if (!window.__recording) { window.__recording = true; const real = window.fetch;
  window.fetch = (u, o = {}) => {
    if ((o.method || 'GET') !== 'GET') window.__sent.push(String(u));
    return real(u, o); }; } return 1; })()"""


def q(selector):
    return f'document.querySelector({selector!r})'


def hold_press(b, selector, secs):
    """Press the pointer on `selector`, keep it down for `secs`, then let go."""
    import common
    x, y = common.center(b, selector)
    if isinstance(b, common.Chromium):
        at = {'x': x, 'y': y, 'button': 'left', 'clickCount': 1}
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', **at})
        b.send('Input.dispatchMouseEvent', {'type': 'mousePressed', **at})
        b.sleep(secs)
        b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', **at})
    else:
        b._post('/actions', {'actions': [{
            'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
            {'type': 'pointerDown', 'button': 0}, {'type': 'pause', 'duration': int(secs * 1000)},
            {'type': 'pointerUp', 'button': 0}]}]})
    b.sleep(0.4)


def hold_space(b, secs):
    """Keep Space down on the element with the focus for `secs`, then let go."""
    import common
    if isinstance(b, common.Chromium):
        at = {'key': ' ', 'code': 'Space', 'windowsVirtualKeyCode': 32}
        b.send('Input.dispatchKeyEvent', {'type': 'keyDown', 'text': ' ', **at})
        b.sleep(secs)
        b.send('Input.dispatchKeyEvent', {'type': 'keyUp', **at})
    else:
        b._post('/actions', {'actions': [{'type': 'key', 'id': 'keys', 'actions': [
            {'type': 'keyDown', 'value': ' '}, {'type': 'pause', 'duration': int(secs * 1000)},
            {'type': 'keyUp', 'value': ' '}]}]})
    b.sleep(0.4)


def two_taps(b, selector, gap):
    """Two real presses on the place of `selector`, `gap` seconds apart, the mouse a pixel on between them, as a
    hand's is."""
    import common
    x, y = common.center(b, selector)
    if isinstance(b, common.Chromium):
        at = {'x': x, 'y': y, 'button': 'left', 'clickCount': 1}
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', **at})
        for count in (1, 2):
            at['clickCount'] = count
            b.send('Input.dispatchMouseEvent', {'type': 'mousePressed', **at})
            b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', **at})
            if count == 1:
                b.sleep(gap / 2)
                at['x'] = x + 1
                b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', **at})
                b.sleep(gap / 2)
    else:
        tap = [{'type': 'pointerDown', 'button': 0}, {'type': 'pointerUp', 'button': 0}]
        b._post('/actions', {'actions': [{
            'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
                {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
                *tap, {'type': 'pause', 'duration': int(gap * 500)},
                {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x) + 1, 'y': int(y)},
                {'type': 'pause', 'duration': int(gap * 500)}, *tap]}]})


def double_taps(b, check, poll, key, dac):
    """A second tap on the button's place, where the computer's side now stands, writes nothing."""
    back = b.page('[innerWidth, innerHeight]')
    for size in ((390, 844), (1280, 720)):
        b.resize(*size)
        for gap in (0.18, 0.32):
            if not poll(lambda: b.page(f'!!{q(key)}'), 6.0):
                check(f'  double tap {size[0]} {gap}: the card is back', False, b.page(SIDE))
                continue
            b.sleep(0.8)
            b.page(f"({q(key)}.scrollIntoView({{block: 'center'}}), window.__sent = [], 1)")
            two_taps(b, key, gap)
            b.sleep(1.0)
            check(f'  two taps {gap} s apart at {size[0]}x{size[1]}: the flip, and nothing written',
                  b.page(SIDE) == 'computer' and b.page('window.__sent') == [],
                  [b.page(SIDE), b.page('window.__sent')])
            back_to(b, poll, dac)
    b.resize(*back)


# The page's model with the device out of reach, its card the longest usual one, and the same device back: no
# card, its volume low. The stream's own word of the card waits until `KEEP_OFF` is taken back.
KEEP_OFF = """(() => { const m = __core.model; const away = structuredClone(m.raw());
  const detail = 'svolder has not found it yet: is it on, in range, and free of the phone app? Next attempt in 12 s.';
  Object.assign(away.device.card, { kind: 'dim', title: `Looking for ${away.device.name}\\u2026`, detail, faults: [],
    spans: [{ code: false, text: detail }], retry_in: 12, try_now: true, trying: false });
  const back = structuredClone(away); const d = back.device;
  Object.assign(d, { card: null, away: false, locked: false, shape: `${d.shape}-back` });
  Object.assign(d.link, { old: false, state: 'on', word: 'connected' });
  const { lo, hi } = d.volume; d.volume.raw = Math.round(lo + 0.15 * (hi - lo)); d.volume.muted = false;
  const was = m.applyPart;
  m.applyPart = (url, name, value) => (name === 'card' ? undefined : was.call(m, url, name, value));
  window.__cards = { away: () => m.replace(structuredClone(away)), back: () => m.replace(structuredClone(back)),
    over() { m.applyPart = was; this.away(); } };
  return 1; })()"""


def press_at(b, x, y):
    """One short press of the mouse at a place of the window, whatever stands there."""
    import common
    if isinstance(b, common.Chromium):
        at = {'x': x, 'y': y, 'button': 'left', 'clickCount': 1}
        b.send('Input.dispatchMouseEvent', {'type': 'mouseMoved', **at})
        b.send('Input.dispatchMouseEvent', {'type': 'mousePressed', **at})
        b.send('Input.dispatchMouseEvent', {'type': 'mouseReleased', **at})
    else:
        b._post('/actions', {'actions': [{
            'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
                {'type': 'pointerMove', 'duration': 0, 'origin': 'viewport', 'x': int(x), 'y': int(y)},
                {'type': 'pointerDown', 'button': 0}, {'type': 'pointerUp', 'button': 0}]}]})


def under_press(b, x, y, quieter):
    """Press at a place of the window: what stood there, and what the page wrote though it is no key of `quieter`."""
    there, soft = b.page(f"""(() => {{ const at = document.elementFromPoint({x}, {y});
      const e = at?.closest('[data-act], [role=slider], button, [id]');
      return [e && (e.dataset.act || e.id || e.getAttribute('aria-label') || e.textContent.slice(0, 20)),
        {list(quieter)!r}.some((k) => at?.closest(k))]; }})()""")
    press_at(b, x, y)
    b.sleep(0.35)
    return there, [] if soft else [f'on {there}: {u}' for u in b.page('window.__sent')]


def volume_moves(b, check, quieter, what, ready, move):
    """The volume `v` moves on the screen by itself, by `move`, once the page stands as `ready` has put it: just after
    it none of the volume's controls answers a press but the keys of `quieter`."""
    sets = f"[...{q(quieter[0])}.closest('section').querySelectorAll('button, [role=slider], #p-ruler')]"
    wrote, under, least = [], set(), 999
    for i in range(b.page(f'{sets}.length')):
        for across, down in ((0.5, 0.5), (0.9, 0.2), (0.1, 0.8)):
            # (what the page writes is refused, and it then reads the device again: it is away)
            b.page('(__cards.back(), 1)')
            b.page(f"(() => {{ const v = {sets}[{i}].closest('section'); {ready}; return 1; }})()")
            b.sleep(0.7)
            x, y, moved = b.page(f"""(() => {{ const at = {sets}[{i}]; const v = at.closest('section');
              const was = v.getBoundingClientRect().top; {move};
              window.__sent = []; const r = at.getBoundingClientRect();
              return [r.left + {across} * r.width, r.top + {down} * r.height,
                Math.abs(v.getBoundingClientRect().top - was)]; }})()""")
            there, sent = under_press(b, round(x), round(y), quieter)
            under.add(there)
            least = min(least, moved)
            wrote += [f'{across},{down} {u}' for u in sent]
    b.page("(document.getElementById('a-line')?.remove(), 1)")
    check(f'  {what}: just after it no press makes it louder',
          least > 30 and wrote == [] and len(under) > 3, [least, wrote[:4], sorted(map(str, under))])


def line_comes(b, check, quieter):
    """A line above the volume comes or goes, as the stream's or the song's does."""
    size = b.page('[innerWidth, innerHeight]')
    # a window that shows the whole page: scrolled, the browser may hold the page still instead
    b.resize(size[0], b.page('document.documentElement.scrollHeight') + 80)
    b.sleep(0.3)
    volume_moves(b, check, quieter, 'a line above the volume comes and goes', 'scrollTo(0, 0)',
                 """const line = document.getElementById('a-line');
                 if (line) line.remove(); else { const p = document.createElement('p'); p.id = 'a-line';
                   p.style.cssText = 'height: 60px; order: -1'; v.before(p); }""")
    b.resize(*size)


def page_gets_shorter(b, check, quieter):
    """Something below the volume goes while the page is scrolled to its end, as the song's words do: the browser
    scrolls back, and the volume comes down on the screen though it stands where it stood in the page."""
    size = b.page('[innerWidth, innerHeight]')
    # a window in which the volume is still to be seen at the page's end
    b.resize(size[0], round(b.page(f"""(() => {{ const v = {q(quieter[0])}.closest('section');
      return document.documentElement.scrollHeight - v.getBoundingClientRect().top - scrollY + 200; }})()""")))
    b.sleep(0.3)
    volume_moves(b, check, quieter, 'the page gets shorter at its end',
                 """const p = document.createElement('p'); p.id = 'a-line';
                 p.style.cssText = `height: ${Math.max(0, innerHeight - document.documentElement.scrollHeight) + 120}px`;
                 document.body.append(p); scrollTo(0, document.documentElement.scrollHeight)""",
                 "document.getElementById('a-line').remove()")
    b.resize(*size)


def card_goes(b, check, poll, keys, quieter):
    """The device is back just before a press aimed at one of the card's `keys` lands: the card has gone, what
    stood below it has moved up, and nothing of it answers that press but the keys of `quieter`, which can only
    make it quieter and are heard at once."""
    size = b.page('[innerWidth, innerHeight]')
    errors = len(b.errors)
    b.page(KEEP_OFF)
    for wide, high in ((390, 844), (360, 740), (320, 568)):
        b.resize(wide, high)
        wrote, under, pressed = [], set(), 0
        for key in keys:
            for across, down in ((0.1, 0.5), (0.5, 0.5), (0.9, 0.5), (0.5, 0.95)):
                b.page('(__cards.away(), 1)')
                b.sleep(0.65)
                box = b.page(f"""(() => {{ const k = {q(key)}; if (!k) return null; k.scrollIntoView({{ block: 'center' }});
                  const r = k.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }})()""")
                if not box:
                    continue
                x, y = round(box[0] + across * box[2]), round(box[1] + down * box[3])
                b.page('(window.__sent = [], __cards.back(), 1)')
                gone = poll(lambda: not b.page(f'!!{q(key)}'), 3.0)
                there, sent = under_press(b, x, y, quieter)
                pressed += bool(gone)
                under.add(there)
                wrote += [f'{key} {across},{down} {u}' for u in sent]
        check(f'  the device comes back under a press aimed at the card at {wide}x{high}: nothing is written',
              pressed == 4 * len(keys) and wrote == [], [pressed, wrote[:4], sorted(under)])
    b.resize(390, 844)
    for key in quieter:
        b.page('(__cards.away(), 1)')
        b.sleep(0.65)
        b.page('(window.__sent = [], __cards.back(), 1)')
        poll(lambda: not b.page(f'!!{q(keys[0])}'), 3.0)
        x, y = b.page(f"""(() => {{ const k = {q(key)}; k.scrollIntoView({{ block: 'center' }});
          const r = k.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }})()""")
        press_at(b, round(x), round(y))
        check(f'  the device comes back and {key} is pressed at once: it is heard',
              bool(poll(lambda: b.page('window.__sent'), 3.0)), b.page('window.__sent'))
    if quieter:
        line_comes(b, check, quieter)
        page_gets_shorter(b, check, quieter)
    b.page('(__cards.over(), 1)')
    b.resize(*size)
    b.sleep(0.65)
    # (what a quieter key wrote is refused: the device is away)
    b.errors[errors:] = [e for e in b.errors[errors:] if 'status of 409' not in e]


def back_to(b, poll, dac):
    """Flip back to the device's side with its switch, and let the page draw it: a theme may give the
    switch the focus once the screen is there."""
    b.page(f'({q(dac)}.click(), 1)')
    poll(lambda: b.page(SIDE) == 'dac', 4.0)
    b.sleep(1.5)


def case(b, check, poll, key, switch, dac, words='Use this computer', try_key=None, keys_work=False, quieter=()):
    """`key`, `switch`, `dac` and `try_key` are selectors: the card's button, the side switch's computer half,
    the switch's device half and the card's `Try now` (None: a card without one). `keys_work` also lets the
    focus go and presses ArrowDown, which a theme's own keys answer with the computer's volume (it starts at full).
    `quieter` are the keys for quieter and mute of a theme whose card stands above the volume and moves it."""
    poll(lambda: b.page(f'!!{q(key)}'), 8.0)
    got = b.page(f"""(() => {{ const k = {q(key)}; if (!k) return null; const t = {q(try_key) if try_key else 'null'};
      return {{ words: k.textContent, quiet: k.getAttribute('aria-disabled'),
        after: t ? t.nextElementSibling === k : null,
        line: t ? Math.abs((t.getBoundingClientRect().top + t.getBoundingClientRect().bottom)
          - (k.getBoundingClientRect().top + k.getBoundingClientRect().bottom)) / 2 : 0 }}; }})()""")
    check(f'use_this_computer: the card has `{words}`, never quiet, after Try now on its line',
          bool(got) and got['words'] == words and got['quiet'] is None and got['after'] is not False
          and got['line'] <= 3, got)
    if not got:
        return
    b.page(REC)
    if try_key:
        b.page(f'({q(try_key)}.focus(), 1)')
        b.press('Tab')
    else:
        b.page(f'({q(key)}.focus(), 1)')
    at = f'document.activeElement === {q(key)}'
    check('  Tab reaches it', b.page(at), b.page('document.activeElement.outerHTML'))
    b.sleep(2.5)
    check('  it keeps the focus while the card is drawn again', b.page(at), b.page('document.activeElement.outerHTML'))
    for name in ('Enter', ' '):
        if not poll(lambda: b.page(f'!!{q(key)}'), 6.0):
            check(f'  the card is back with it for {name!r}', False, b.page(SIDE))
            return
        b.page(f'({q(key)}.focus(), 1)')
        b.press(name)
        went = poll(lambda: b.page(SIDE) == 'computer' and not b.page(f'!!{q(key)}'), 6.0)
        check(f'  pressed with {name!r}: the computer\'s side, and the card gone', bool(went), [b.page(SIDE)])
        here = f'document.activeElement === {q(switch)}'
        check('  the focus is on the side switch', bool(poll(lambda: b.page(here), 4.0)),
              b.page('document.activeElement.outerHTML.slice(0, 200)'))
        check('  nothing is written to the daemon', b.page('window.__sent') == [], b.page('window.__sent'))
        check('  and nothing says the device came back', not b.page("document.body.innerText.includes('Reconnected')"))
        if keys_work and name == 'Enter':
            # the arrows are the page's only with no control focused, here as after the switch's own press
            b.page('(document.activeElement.blur(), 1)')
            b.press('ArrowDown')
            check('  the theme\'s keys answer for the computer: ArrowDown, the focus let go, writes its volume',
                  bool(poll(lambda: any('host' in u for u in b.page('window.__sent')), 4.0)), b.page('window.__sent'))
        back_to(b, poll, dac)
        b.page('(window.__sent = [], 1)')
    poll(lambda: b.page(f'!!{q(key)}'), 6.0)
    # a press that spans a redraw of the card still lands
    hold_press(b, key, 2.5)
    check('  a press held while the card is drawn again still flips',
          bool(poll(lambda: b.page(SIDE) == 'computer', 4.0)), b.page(SIDE))
    back_to(b, poll, dac)
    if poll(lambda: b.page(f'!!{q(key)}'), 6.0):
        b.page(f'({q(key)}.focus(), 1)')
        hold_space(b, 2.5)
        check('  Space held while the card is drawn again still flips',
              bool(poll(lambda: b.page(SIDE) == 'computer', 4.0)), b.page(SIDE))
        back_to(b, poll, dac)
    double_taps(b, check, poll, key, dac)
    card_goes(b, check, poll, [k for k in (key, try_key) if k], quieter)
    time.sleep(0.5)
