# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's two guests in a browser: the ball of mirrors (themes/voidgarden/proto/arc-ball.js) and the wheel of
glass drops (layers/drops.js), and the rule that has never both (vj/ball-or-wheel.js). A cell is one engine at one tier;
every cell is the software renderer. A guest is counted by its own numbers and by its meshes; by pixels, the picture is
frozen and drawn with its meshes and without them, and differs at its place.
  called                 `call:ball` and `call:wheel`: that one is in the picture, by numbers and by pixels, the other is
                         not; `call:off` has neither
  in_a_room              in a place with walls the ball is near the eye, and larger than in the open
  no_middle_no_wheel     the ground bars have no middle: no wheel, though it is called
  still_picture          the driver's still of one seed is the same twice, with each guest called
  the_song_decides       a song told to the page beat by beat (a build that climbs and its drop, then a build that is high
                         at once and its drop): the ball, then the wheel, never both in one frame, each goes again; no
                         thing in the scene has its program made at a build or on a drop
  calm                   the same song at Motion Calm: both come, the ball flashes less than half as bright, the wheel
                         throws no spray
  motion_still           Motion Still has neither
  no console error or warning, no CSP violation, no page error
Usage: python3 voidgarden_guests.py chromium|firefox [webgl2,webgpu] [--only case,...]
With WEB_CHECK_SHOTS=<dir> the pictures are written there."""
import base64
import io
import json
import os
import sys
import time

import numpy as np
from PIL import Image

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER as D, check, load, longer, poll

CELLS = ([a for a in sys.argv[2:3] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else None
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
SIZE = (480, 300)
PLACE = 'world:space,centre:sphere'
# the drops of the wheel that are not thrown out: its rings' places (layers/drops-plan.js `RINGS`)
BODIES = 480
# the song: parts of so many beats, one beat a picture; `high`: a build that is nearly there as it is first heard
SONG = [['groove', 8, False], ['build', 32, False], ['drop', 40, False], ['groove', 24, False], ['build', 16, True],
        ['drop', 72, False], ['groove', 12, False]]

# what is there now: each guest's numbers and the instances of its meshes
THERE = """(() => { const c = __core.theme.driver.layerCtx(); const n = { 'arc-ball': 0, drops: 0 };
  c.scene.traverse((o) => { if (o.isMesh && o.name in n) n[o.name] += o.count; });
  const b = c.arc?.ball?.() ?? null;
  return { ball: b && { x: b.x, y: b.y, size: b.size, flash: b.flash, off: Math.max(...b.lift) }, balls: n['arc-ball'],
    wheel: c.wheel ?? 0, drops: n.drops, fits: c.wheelFits !== false, hero: __core.theme.driver.heroAt(),
    draws: __core.theme.driver.perf().draws }; })()"""

# the frozen picture as it is and without the meshes of these names, both drawn now
PAIR = """(() => { const d = __core.theme.driver; const c = d.layerCtx(); const p = d.post();
  const grab = () => { p.render(); const s = document.querySelector('#vg-scene'); const o = document.createElement('canvas');
    o.width = s.width; o.height = s.height; o.getContext('2d').drawImage(s, 0, 0); return o.toDataURL('image/png'); };
  const meshes = []; c.scene.traverse((o) => { if (o.isMesh && NAMES.includes(o.name)) meshes.push(o); });
  grab(); const with1 = grab(); const with2 = grab();
  for (const m of meshes) m.visible = false;
  const without = grab();
  for (const m of meshes) m.visible = true;
  return [with1, with2, without]; })()"""

# the driver's still of a seed, read in the task that drew it: the canvas keeps no picture
STILL = """(async () => { await __core.theme.driver.still(SEED, 20); const s = document.querySelector('#vg-scene');
  const o = document.createElement('canvas'); o.width = s.width; o.height = s.height; o.getContext('2d').drawImage(s, 0, 0);
  return o.toDataURL('image/png'); })()"""

PROGRAMS = '__core.theme.driver.layerCtx().gpu.renderer.info.memory.programs'
# the programs of the things in the scene: each has a vertex program of its own. Those of the chain over the whole picture
# (three calls them `RenderPipeline`) are left out: on WebGPU a lens's chain is made ahead, in the background, at any time
THINGS = '''((r) => [...r._pipelines.programs.vertex.values()].filter((p) => p.name !== 'RenderPipeline').length)'''

# the song told to the page: the score's own step, then the part, the beat and the drop written over it; and what was
# there at the end of the picture before
TELL = """(() => { const c = __core.theme.driver.layerCtx(); const score = c.score; const real = score.step;
  const SONG = PARTS;
  const t = window.__song = { i: -1, done: false, log: [], programs: [], songs: score.songs };
  const meshes = []; const look = () => { let n = 0; let b = 0;
    c.scene.traverse((o) => { if (o.isMesh && o.name === 'drops') n += o.count; if (o.isMesh && o.name === 'arc-ball') b += o.count; });
    const ball = c.arc?.ball?.() ?? null;
    return { ball: b > 0, wheel: (c.wheel ?? 0) > 0, drops: n, flash: ball?.flash ?? 0, asked: [c.calls?.ball === true, c.calls?.wheel === true] }; };
  let from = null; let drop = 0; let dropAt = -99; let last = null;
  score.step = (frame) => {
    if (t.i >= 0 && !t.done) t.log.push({ i: t.i, part: last, ...look(), programs: THINGS(c.gpu.renderer) });
    real.call(score, frame);
    from ??= Math.ceil(score.pos / 4) * 4 + 8;
    t.i++;
    let at = 0; let name = 'groove'; let into = 0; let high = false; let beats = 1;
    for (const [part, n, h] of SONG) { if (t.i < at + n) { [name, beats, high] = [part, n, h]; into = t.i - at; break; } at += n; }
    t.done = t.i >= SONG.reduce((a, p) => a + p[1], 0);
    if (name === 'drop' && last !== 'drop') { drop++; dropAt = from + t.i; }
    last = name;
    const pos = from + t.i; const age = drop ? (pos - dropAt) / 2 : 99;
    Object.assign(score, { part: name, pos, now: pos / 2, bps: 2, slip: 0, songs: t.songs, held: false, quiet: false,
      breath: 0, rest: 0, build: name !== 'build' ? 0 : high ? Math.min(0.9 + into * 0.01, 1) : 0.06 + 0.94 * (into / beats) });
    Object.assign(score.fell, { no: drop, on: name === 'drop', beat: drop ? pos - dropAt : 99 });
    Object.assign(score.drop, { no: drop, on: name === 'drop', sure: true, pos: drop ? dropAt : -99, age });
  };
  // (what the page's own music had called goes, and its loop is known and never runs: only the builds and drops call)
  c.calls = null;
  const pattern = c.pattern; const heard = pattern.step;
  pattern.step = function (...a) { const p = heard.apply(this, a); p.known = 99; return p; };
  Object.defineProperty(pattern, 'runs', { configurable: true, get: () => false, set: () => {} });
  return 1; })()"""


def wants(case):
    return ONLY is None or case in ONLY


def picture(url, name):
    img = Image.open(io.BytesIO(base64.b64decode(url.split(',')[1]))).convert('RGB')
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        img.save(f'{SHOTS}/{name}.png')
    return np.asarray(img).astype(np.float64)


def open_page(b, d, cell, words, seen, motion=None):
    """A page of the words at a Motion level, its theme mounted and drawing on the asked tier; `seen` takes the log of
    the page before it."""
    if seen['open']:
        seen['logs'] += vb.logs(b)
    b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
    key = 'svolder.theme.voidgarden.motion'
    b.page(f"(() => {{ localStorage.setItem('{key}', '{json.dumps(motion or 'full')}'); return 1; }})()")
    gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
    load(b, d, f'?theme=voidgarden&vg-debug={words},vj:off{gpu}')
    seen['open'] = True

    def up():
        try:
            return b.page(f'{D}.tier()') == cell and b.page(f'{D}.perf().draws') > 2
        except RuntimeError:
            return False
    if not poll(up, vb.START_S, 0.3):
        raise RuntimeError(f'[{cell}] the page of {words} did not start on its tier')
    b.page(f'{D}.hold(0, 60)')


def there(b):
    return b.page(THERE)


def later(b, pictures=8):
    """What is there after so many more pictures."""
    want = there(b)['draws'] + pictures
    poll(lambda: there(b)['draws'] >= want, 600.0, 0.5)
    return there(b)


def whole(b, name):
    """The called guest once it has come and is all there, or what there is after the wait."""
    def come():
        got = there(b)
        if name == 'wheel':
            return got if got['wheel'] > 0.99 and got['drops'] > 100 else None
        return got if got['balls'] > 0 and got['ball'] and got['ball']['off'] < 0.05 else None
    return poll(come, 600.0, 0.5) or there(b)


def seen_at(b, tag, name, got):
    """The frozen picture differs with the guest's meshes, at its place."""
    b.page(f'{D}.freeze()')
    names = ['arc-ball', 'arc-glints'] if name == 'ball' else ['drops']
    urls = b.page(PAIR.replace('NAMES', json.dumps(names)))
    one, two, without = (picture(u, f'{tag}-{name}-{k}') for u, k in zip(urls, ('with', 'again', 'without')))
    h, w = one.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    if name == 'ball':
        cx, cy, r = got['ball']['x'], got['ball']['y'], got['ball']['size'] * h / 2
    else:
        (cx, cy), r = got['hero'][:2], 0.9 * h / 2
    disc = (x - (cx + 1) * w / 2) ** 2 + (y - (1 - cy) * h / 2) ** 2 <= r * r
    noise = np.abs(one - two).mean(axis=2)[disc].mean() if disc.any() else 99.0
    apart = np.abs(one - without).mean(axis=2)[disc]
    changed = (apart > 12).mean() if disc.any() else 0.0
    said = f'{changed:.1%} of {int(disc.sum())} points changed, mean {apart.mean() if disc.any() else 0:.2f} (twice the same: {noise:.2f})'
    print(f'info {tag} {name} pixels {said}', flush=True)
    check(f'{tag} called: {name} by pixels', disc.sum() > 100 and changed > 0.08 and apart.mean() > 3 * noise + 1, said)


def called(b, d, cell, tag, seen, sizes):
    for name, other in (('ball', 'wheel'), ('wheel', 'ball')):
        open_page(b, d, cell, f'call:{name},{PLACE}', seen)
        got = whole(b, name)
        print(f'info {tag} call:{name} {json.dumps(got)}', flush=True)
        if name == 'ball':
            ball = got['ball']
            mine = got['balls'] > 0 and bool(ball) and abs(ball['x']) < 1.1 and abs(ball['y']) < 1.1 and ball['size'] > 0.03
            sizes['open'] = ball['size'] if ball else None
            theirs = got['wheel'] == 0 and got['drops'] == 0
        else:
            mine = got['wheel'] > 0.99 and got['drops'] > 100
            theirs = got['balls'] == 0 and got['ball'] is None
        check(f'{tag} called: {name} by its numbers', mine, str(got))
        check(f'{tag} called: {name} has no {other} beside it', theirs, str(got))
        if mine:
            seen_at(b, tag, name, got)
    open_page(b, d, cell, f'call:off,{PLACE}', seen)
    got = later(b)
    check(f'{tag} called: off has neither', got['balls'] == 0 and got['ball'] is None and got['wheel'] == 0 and got['drops'] == 0,
          str(got))


def in_a_room(b, d, cell, tag, seen, sizes):
    open_page(b, d, cell, 'call:ball,world:library', seen)
    got = whole(b, 'ball')
    size = got['ball']['size'] if got['ball'] else 0
    said = f'radius {size:.3f} half pictures in the library, {sizes.get("open")} in the open'
    print(f'info {tag} room {said}', flush=True)
    check(f'{tag} in_a_room: the ball is near the eye', size > 0.33 and size > (sizes.get('open') or 0.3), said)
    if got['ball']:
        seen_at(b, f'{tag}-room', 'ball', got)


def no_middle_no_wheel(b, d, cell, tag, seen):
    open_page(b, d, cell, 'call:wheel,world:ground,centre:landbars', seen)
    got = later(b, 10)
    check(f'{tag} no_middle_no_wheel', not got['fits'] and got['wheel'] == 0 and got['drops'] == 0, str(got))


def still_picture(b, d, cell, tag, seen):
    for name in ('ball', 'wheel'):
        open_page(b, d, cell, f'call:{name},{PLACE}', seen)
        whole(b, name)
        b.page(f'{D}.freeze()')
        shots = []
        for k, seed in enumerate((4, 8, 4)):
            url = longer(b, STILL.replace('SEED', str(seed)))
            shots.append(picture(url, f'{tag}-still-{name}-{k}'))
        got = there(b)
        print(f'info {tag} still with call:{name}: {json.dumps(got)}', flush=True)
        apart, other = np.abs(shots[0] - shots[2]).mean(), np.abs(shots[0] - shots[1]).mean()
        check(f'{tag} still_picture: {name} called, the same seed twice', apart < 0.5 and other > 2,
              f'{apart:.3f} of 255, another seed {other:.2f}')


def settled(b, tag):
    """Wait until the page has made what it makes ahead: no new program over a dozen pictures."""
    def still_made():
        before = b.page(PROGRAMS)
        later(b, 12)
        return b.page(PROGRAMS) == before
    if not poll(still_made, 900.0, 0.5):
        raise RuntimeError(f'{tag} the page goes on making programs: {b.page(PROGRAMS)}')


def played(b, d, cell, tag, seen, motion):
    """The song told to a page of this Motion level: the log, one row a picture."""
    open_page(b, d, cell, PLACE, seen, motion)
    settled(b, tag)
    b.page(TELL.replace('PARTS', json.dumps(SONG)).replace('THINGS', THINGS))
    if not poll(lambda: b.page('window.__song.done'), 1500.0, 1.0):
        raise RuntimeError(f'{tag} the song did not end: picture {b.page("window.__song.i")}')
    return b.page('window.__song.log')


def visits(log, name):
    """[first, last] picture of each stay of a guest."""
    out = []
    for row in log:
        if row[name]:
            if out and row['i'] - out[-1][1] <= 1:
                out[-1][1] = row['i']
            else:
                out.append([row['i'], row['i']])
    return out


def both_come(tag, case, log):
    # (what the page's own music had brought there before the song was told is gone first)
    clean = next((k for k, r in enumerate(log) if not (r['ball'] or r['wheel'])), 0)
    log = log[clean:]
    ball, wheel = visits(log, 'ball'), visits(log, 'wheel')
    both = [r['i'] for r in log if r['ball'] and r['wheel']]
    asked = [r['i'] for r in log if all(r['asked'])]
    said = f'ball {ball}, wheel {wheel}, both in {both[:6]}'
    print(f'info {tag} {case}: {said}', flush=True)
    first_drop, second_build = 40, 104
    check(f'{tag} {case}: the ball comes with the build that climbs and stays over its drop',
          len(ball) == 1 and 8 <= ball[0][0] < first_drop and ball[0][1] > first_drop + 16, said)
    check(f'{tag} {case}: the wheel comes with the build that is high at once and stays over its drop',
          len(wheel) == 1 and wheel[0][0] >= second_build and wheel[0][1] > second_build + 32, said)
    check(f'{tag} {case}: never both in one picture', not both and not asked, said)
    check(f'{tag} {case}: each goes again', bool(ball) and bool(wheel) and ball[0][1] < second_build
          and wheel[0][1] < log[-1]['i'], said)


def the_song(b, d, cell, tag, seen):
    logs = {}
    if wants('the_song_decides') or wants('calm'):
        logs['full'] = played(b, d, cell, tag, seen, None)
    if wants('the_song_decides'):
        log = logs['full']
        both_come(tag, 'the_song_decides', log)
        programs = [r['programs'] for r in log]
        grew = [(r['i'], r['part'], r['programs']) for was, r in zip(log, log[1:]) if r['programs'] > was['programs']]
        check(f'{tag} the_song_decides: no thing in the scene has its program made at a build or on a drop', programs[0] > 20 and not grew,
              f'{programs[0]} before, made at (picture, part, programs) {grew[:8]}')
    if wants('calm'):
        log = played(b, d, cell, tag, seen, 'calm')
        both_come(tag, 'calm', log)
        flash = {k: max(r['flash'] for r in v) for k, v in (('full', logs['full']), ('calm', log))}
        spray = {k: max(r['drops'] for r in v) for k, v in (('full', logs['full']), ('calm', log))}
        print(f'info {tag} calm: flash {flash}, drops drawn at the most {spray}', flush=True)
        check(f'{tag} calm: the ball flashes less than half as bright', flash['full'] > 0.3 and flash['calm'] < 0.6 * flash['full'],
              str(flash))
        check(f'{tag} calm: the wheel throws no spray', spray['full'] > BODIES >= spray['calm'] > 100, str(spray))


def motion_still(b, d, cell, tag, seen):
    for name in ('ball', 'wheel'):
        open_page(b, d, cell, f'call:{name},{PLACE}', seen, 'still')
        got = later(b, 5)
        check(f'{tag} motion_still: no {name}, though it is called',
              got['balls'] == 0 and got['ball'] is None and got['wheel'] == 0 and got['drops'] == 0, str(got))


def one_cell(cell):
    tag = f'[{vb.engine}-{cell}]'
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell, size=SIZE)
    seen = {'open': False, 'logs': []}
    sizes = {}
    began = time.time()
    try:
        vb.forget(b, d)
        if wants('called'):
            called(b, d, cell, tag, seen, sizes)
        if wants('in_a_room'):
            in_a_room(b, d, cell, tag, seen, sizes)
        if wants('no_middle_no_wheel'):
            no_middle_no_wheel(b, d, cell, tag, seen)
        if wants('still_picture'):
            still_picture(b, d, cell, tag, seen)
        the_song(b, d, cell, tag, seen)
        if wants('motion_still'):
            motion_still(b, d, cell, tag, seen)
        found = seen['logs'] + vb.logs(b)
        check(f'{tag} no console error or warning, no CSP violation, no page error', found == [], str(found[:4]))
    finally:
        print(f'info {tag} {time.time() - began:.0f} s', flush=True)
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one_name in CELLS:
    one_cell(one_name)
vb.done('voidgarden_guests.py')
