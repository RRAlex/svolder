# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's contrast (themes/voidgarden/tsl/contrast.js) in a browser: what the last step does to a picture. A cell is one
engine at one tier (as voidgarden_grade.py); every cell is the software renderer. Each picture is a still drawn on the canvas
at 640 x 400 (`driver.still`, which goes through the post chain), drawn again with the step held off, in every colour and in
one; light and hue are OKLab's.
  the_lights_hold_and_the_middle_sinks  the light's 99th and 95th percentiles fall by 0.03 at most (ground: the 95th is haze, only printed);
                                    where the median is over 0.4 it sinks by 0.06 or more
  every_colour_stays                over the points coloured with and without: the hue turns under 4 degrees on average, and no 30-degree
                                    sector of hue with over 3 % of the colour loses more than half of its share
  details_stay                      95 % of the points that stand out from their 5 x 5 surroundings still do
  what_is_brighter_stays_brighter   99 % of the pairs 8 points apart whose light differs keep their order
  one_colour_keeps_one              in one colour, 85 % of the colour left lies near the one the step says it keeps
  a_grey_cover_stays_lit            the three colours one grey, in one colour: lit, and no number that is none
  a_hit_goes_out_as_it_came         a white flash at its strongest is white to the corners, a black frame black, in every world
  a_still_is_the_same_twice         a seed's still, another's, the first again: the same picture
  the_layer_tells_it_the_frame      the post layer tells the step the frame: a live one its time, a still none and a new scene; the
                                    word `contrast:` holds it
  a_new_scene_has_its_contrast_soon live pictures at 1/30 s: half a second after a new scene the curve is near its still's, also
                                    when the first 0.3 s are black
  black_tells_it_nothing            2 s of black leave its numbers as they were
  one_colour_reaches_the_picture    a live page held in a break: the number the picture is drawn with goes over 0.95
  the_chain_frees_the_contrast      a remount disposes of it, once
  a_hue_picked_again_turns_all_the_way  one colour kept, then a scene whose picture lacks it: the kept hue leaves it and ends
                                    within 3 degrees of one of the new scene's three
  nothing_is_built_when_one_colour_begins  no program and no pipeline when `one` leaves 0
  the_maps_follow_a_new_size        1280 x 800, then 390 x 844: the maps have the picture's shape
  a_page_left_while_it_compiles_says_nothing  the theme left as it mounts, ten times
  no console error or warning, no CSP violation, no page error
With WEB_CHECK_SHOTS=<dir> every picture is written there. Usage: python3 voidgarden_contrast.py chromium|firefox
[webgl2,webgpu] (both tiers by default) [--only=reach,hue] (only the named groups, each on its own page: `reach` the live
break that reaches the picture and is freed, `hue` the hue that is picked again)"""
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

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
ONLY = next((a.split('=', 1)[1].split(',') for a in sys.argv[2:] if a.startswith('--only=')), None)
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
SIZE = (640, 400)
AT = 20
# seed, the words of its page (the contrast's own word holds only what the layer says; the pictures are drawn with it held)
STILLS = [('underwater', 4, 'world:underwater'), ('ground', 8, 'world:ground'), ('space', 21, 'world:space,contrast:off'),
          ('sandstorm', 5, 'world:ground,atmo:sandstorm')]
NOIR = ('noir', 11, 'world:ground,atmo:noir,contrast:one')
# counts every program and pipeline the page builds
BUILDS = """window.__made = 0;
if (window.GPUDevice) for (const k of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline']) {
  const f = GPUDevice.prototype[k]; GPUDevice.prototype[k] = function (x) { window.__made++; return f.call(this, x); }; }
{ const f = WebGL2RenderingContext.prototype.linkProgram;
  WebGL2RenderingContext.prototype.linkProgram = function (p) { window.__made++; return f.call(this, p); }; }"""
# what the cases do in the page: the canvas as a picture; the chain drawn again with the step held (without what is drawn
# over the finished picture, such as a veil), and with a hit at its strongest; a still with the layer's words to the step kept (`told`) and, with `over`, the
# step given those instead
TOOLS = f"""(() => {{ const d = {D};
  const grab = () => {{ const s = document.querySelector('#vg-scene'); const c = document.createElement('canvas');
    c.width = s.width; c.height = s.height; c.getContext('2d').drawImage(s, 0, 0); return c.toDataURL('image/png'); }};
  const held = (how) => {{ const p = d.post(); p.setContrast({{ on: true, one: 0, dt: null, fresh: false, ...how }}); p.render(); return grab(); }};
  const still = async (seed, over) => {{ const p = d.post(); const real = p.setContrast; const told = [];
    p.setContrast = (how) => {{ told.push({{ ...how }}); real({{ ...how, ...over }}); }};
    try {{ await d.still(seed, {AT}); return {{ told, png: grab() }}; }} finally {{ p.setContrast = real; }} }};
  const hit = (kind, age) => {{ const h = d.post().stages.hits; h.update({{ level: 1, hit: {{ kind, age, dur: 1, k: 1, seed: 3 }} }});
    try {{ return held({{}}); }} finally {{ h.update({{ level: 0 }}); }} }};
  window.__c = {{ grab, held, hit, still, read: () => d.layerCtx().chain.contrast() }};
  return 1; }})()"""


def picture(url, name=None):
    img = Image.open(io.BytesIO(base64.b64decode(url.split(',')[1]))).convert('RGB')
    if SHOTS and name:
        os.makedirs(SHOTS, exist_ok=True)
        img.save(f'{SHOTS}/{name}.png')
    return np.asarray(img).astype(np.float64)


def oklab(rgb):
    c = rgb / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    to_lms = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
                       [0.0883024619, 0.2817188376, 0.6299787005]])
    lms = np.cbrt(lin @ to_lms.T)
    to_lab = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
                       [0.0259040371, 0.7827717662, -0.8086757660]])
    return lms @ to_lab.T


def local_mean(light):
    """The mean of each point's 5 x 5 surroundings."""
    p = np.pad(light, 2, mode='edge')
    s = np.pad(p.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    return (s[5:, 5:] - s[:-5, 5:] - s[5:, :-5] + s[:-5, :-5]) / 25


def hues(lab):
    return np.degrees(np.arctan2(lab[..., 2], lab[..., 1])) % 360, np.hypot(lab[..., 1], lab[..., 2])


def lights_hold(tag, off, both, haze=False):
    a, b = oklab(off)[..., 0], oklab(both)[..., 0]
    p99, p99b, p95, p95b = (np.percentile(x, q) for q in (99, 95) for x in (a, b))
    mid, midb = np.median(a), np.median(b)
    said = f'99th {p99:.3f} -> {p99b:.3f}, 95th {p95:.3f} -> {p95b:.3f}, median {mid:.3f} -> {midb:.3f}'
    print(f'info {tag} light {said}', flush=True)
    held_up = p99b >= p99 - 0.03 and (haze or p95b >= p95 - 0.03)  # haze: there the brightest twentieth is haze, which sinks
    check(f'{tag} the_lights_hold_and_the_middle_sinks', held_up and (mid <= 0.4 or midb <= mid - 0.06), said)


def colours_stay(tag, off, both):
    (ha, ca), (hb, cb) = hues(oklab(off)), hues(oklab(both))
    on = (ca > 0.05) & (cb > 0.05)
    if not on.any():
        check(f'{tag} every_colour_stays: the picture has colour', False)
        return
    turn = np.abs((hb[on] - ha[on] + 180) % 360 - 180).mean()
    share = lambda h: np.bincount((h // 30).astype(int), minlength=12) / h.size
    before, after = share(ha[on]), share(hb[on])
    lost = [(i * 30, round(float(before[i]), 3), round(float(after[i]), 3)) for i in range(12)
            if before[i] > 0.03 and after[i] < before[i] / 2]
    said = f'{on.mean():.1%} coloured, mean turn {turn:.2f} degrees, sectors lost {lost}'
    print(f'info {tag} colour {said}', flush=True)
    check(f'{tag} every_colour_stays', turn < 4 and not lost, said)


def details_stay(tag, off, both):
    a, b = oklab(off)[..., 0], oklab(both)[..., 0]
    stood = np.abs(a - local_mean(a)) >= 0.04
    kept = (np.abs(b - local_mean(b))[stood] >= 0.02).mean() if stood.any() else 0.0
    print(f'info {tag} details {kept:.2%} of {int(stood.sum())}', flush=True)
    check(f'{tag} details_stay', kept >= 0.95, f'{kept:.2%} of {int(stood.sum())}')


def order_stays(tag, off, both):
    a, b = oklab(off)[..., 0], oklab(both)[..., 0]
    pairs = [(a[:, 8:] - a[:, :-8], b[:, 8:] - b[:, :-8]), (a[8:] - a[:-8], b[8:] - b[:-8])]
    apart = [np.abs(x) > 0.05 for x, _ in pairs]
    n = sum(int(m.sum()) for m in apart)
    same = sum(int((np.sign(x[m]) == np.sign(y[m])).sum()) for (x, y), m in zip(pairs, apart)) / max(n, 1)
    print(f'info {tag} order {same:.3%} of {n}', flush=True)
    check(f'{tag} what_is_brighter_stays_brighter', n > 0 and same >= 0.99, f'{same:.3%} of {n}')


def keeps_one(tag, one, kept):
    h, c = hues(oklab(one))
    on = c > 0.05
    want = np.degrees(np.arctan2(kept[1], kept[0])) % 360
    near = (np.abs((h[on] - want + 180) % 360 - 180) <= 75).mean() if on.any() else 0.0
    said = f'{on.mean():.1%} coloured, {near:.1%} of it within 75 degrees of {want:.0f}'
    print(f'info {tag} one colour {said}', flush=True)
    check(f'{tag} one_colour_keeps_one', on.mean() >= 0.01 and near >= 0.85, said)


def open_page(b, d, cell, words, seen):
    """A page of the words, its theme mounted and drawing on the asked tier; `seen` takes what the page before it logged."""
    if seen.get('open'):
        seen['logs'] += vb.logs(b)
    gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
    load(b, d, f'?theme=voidgarden&vg-debug={words}{gpu}')
    seen['open'] = True

    def up():
        try:
            return b.page(f'{D}.tier()') == cell and b.page(f'{D}.perf().draws') > 2
        except RuntimeError:
            return False
    if not poll(up, vb.START_S, 0.3):
        raise RuntimeError(f'[{cell}] the page of {words} did not start on its tier')


def freeze(b):
    b.page(f'(async () => {{ const d = {D}; d.freeze(); d.hold(0, 60); return 1; }})()')
    b.page(TOOLS)


def still(b, seed, **over):
    return longer(b, f'window.__c.still({seed}, {json.dumps(over)})')


def held(b, how, name=None):
    return picture(b.page(f'window.__c.held({json.dumps(how)})'), name)


def read(b):
    return longer(b, 'window.__c.read()')


def steps(b, n, one=0, black=0):
    """`n` live pictures 1/30 s apart, the first `black` of them black; the numbers after the last."""
    b.page(f"""(() => {{ const p = {D}.post(); const ex = p.uniforms.exposure; const was = ex.value;
      for (let i = 0; i < {n}; i++) {{ ex.value = i < {black} ? 0 : was;
        p.setContrast({{ on: true, one: {one}, dt: 1 / 30, fresh: false }}); p.render(); }}
      ex.value = was; return 1; }})()""")
    return read(b)


def pictures(b, tag, name, seed):
    """The still of the seed, and it again with the step off, in every colour and in one."""
    got = still(b, seed)
    told = got['told'][0]
    return told, picture(got['png'], f'{tag}-{name}-plain'), held(b, {'on': False}, f'{tag}-{name}-off'), \
        held(b, {}, f'{tag}-{name}-all')


def one_of(b, tag, name):
    one = held(b, {'one': 1}, f'{tag}-{name}-one')
    return one, read(b)['kept']


def hits_as_they_came(b, tag, name):
    """The hits that give the whole frame its colour, with the step on."""
    for kind, age, least, most in (('white', 0.06, 252, 255), ('black', 0.5, 0, 3)):
        got = picture(b.page(f'window.__c.hit({json.dumps(kind)}, {age})'), f'{tag}-{name}-{kind}')
        check(f'{tag} [{name}] a_hit_goes_out_as_it_came: {kind}', got.min() >= least and got.max() <= most,
              f'{got.min():.0f} to {got.max():.0f} of 255')


def told_still(told, one=0, on=True):
    return told == {'on': on, 'one': one, 'dt': None, 'fresh': True}


def underwater(b, tag, seed):
    """The live page's own cases, then the still's."""
    # the words the layer gives the step while the scene runs
    b.page(f"""(() => {{ const p = {D}.post(); const real = p.setContrast; window.__told = [];
      p.setContrast = (how) => {{ window.__told.push({{ ...how }}); real(how); }}; return 1; }})()""")
    live = poll(lambda: len(b.page('window.__told')) >= 3 and b.page('window.__told.slice(1, 3)'), vb.START_S, 0.5)
    check(f'{tag} the_layer_tells_it_the_frame: a live one its time',
          bool(live) and all(t['on'] and isinstance(t['dt'], (int, float)) and t['dt'] >= 0 and not t['fresh']
                             and 0 <= t['one'] <= 1 for t in live), str(live))
    freeze(b)
    # before anything was drawn in one colour
    still(b, seed)
    steps(b, 30)
    before = b.page('window.__made')
    steps(b, 5, one=1)
    built = b.page('window.__made') - before
    check(f'{tag} nothing_is_built_when_one_colour_begins', before > 0 and built == 0, f'{built} built after {before}')
    told, plain, off, both = pictures(b, tag, 'underwater', seed)
    check(f'{tag} the_layer_tells_it_the_frame: a still none, and a new scene', told_still(told), str(told))
    same = np.abs(plain - both).mean()
    check(f'{tag} the_layer_tells_it_the_frame: the still is the picture in every colour', same < 0.5, f'{same:.3f}')
    still(b, 8)
    again = picture(still(b, seed)['png'])
    apart = np.abs(again - plain).mean()
    check(f'{tag} a_still_is_the_same_twice', apart < 0.5, f'{apart:.3f} of 255')
    return off, both


def reaches_the_picture(b, tag):
    """A live page held in a break, then left."""
    one = f'{D}.post().contrast.uniforms.one.value'
    got = poll(lambda: b.page(one) > 0.95, vb.START_S, 0.5)
    check(f'{tag} one_colour_reaches_the_picture', bool(got), str(b.page(one)))
    b.page(f"""(() => {{ const c = {D}.post().contrast; const real = c.dispose; window.__freed = 0;
      c.dispose = () => {{ window.__freed++; real(); }}; return 1; }})()""")
    b.page('(async () => { await __core.remount(); return 1; })()')
    poll(lambda: b.page('window.__freed') > 0, vb.START_S, 0.5)  # (it waits for the compiles still queued)
    freed = b.page('window.__freed')
    check(f'{tag} the_chain_frees_the_contrast', freed == 1, str(freed))


def hue_of(a, b):
    return float(np.degrees(np.arctan2(b, a))) % 360


def apart_from(hue, others):
    """How many degrees `hue` is from the nearest of `others`."""
    return min(abs((hue - h + 180) % 360 - 180) for h in others)


def scene_hues(b):
    """OKLab's hues of the scene's three colours, which the page holds linear."""
    rgb = np.array(b.page(f"""(() => {{ const u = {D}.layerCtx().u;
      return ['colAccent', 'colA', 'colB'].map((k) => u[k].value.toArray()); }})()"""))
    srgb = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.clip(rgb, 0, None) ** (1 / 2.4) - 0.055)
    return [hue_of(lab[1], lab[2]) for lab in oklab(srgb * 255)]


def turns_all_the_way(b, tag):
    """One colour kept on seed 4, then seed 21, whose picture lacks it."""
    still(b, 4)
    steps(b, 60, one=1)
    was = hue_of(*read(b)['kept'])
    still(b, 21, one=1, dt=1 / 30)
    hues = scene_hues(b)
    for _ in range(3):
        steps(b, 60, one=1)
    now = hue_of(*read(b)['kept'])
    said = f'kept {was:.1f} -> {now:.1f}, the scene\'s {", ".join(f"{h:.1f}" for h in hues)}'
    print(f'info {tag} hue {said}', flush=True)
    check(f'{tag} a_hue_picked_again_turns_all_the_way: it is picked again', apart_from(now, [was]) > 3, said)
    check(f'{tag} a_hue_picked_again_turns_all_the_way', apart_from(now, hues) <= 3, said)


def black_and_new(b, tag):
    """A page with no world of its own: black pictures, and a change of scene."""
    first = 4
    still(b, first)
    numbers = {first: read(b)}
    dark = picture(b.page(f"""(() => {{ const ex = {D}.post().uniforms.exposure; const was = ex.value; ex.value = 0;
      const url = window.__c.held({{ dt: 1 / 30 }}); ex.value = was; return url; }})()"""), f'{tag}-black')
    check(f'{tag} black_tells_it_nothing: the picture is black', np.percentile(oklab(dark)[..., 0], 95) < 0.2,
          f'95th {np.percentile(oklab(dark)[..., 0], 95):.3f}')
    still(b, first)
    was = read(b)
    after = steps(b, 60, black=60)
    said = ', '.join(f'{k} {was[k]:.3f} -> {after[k]:.3f}' for k in ('top', 'middle', 'bend'))
    print(f'info {tag} black {said}', flush=True)
    check(f'{tag} black_tells_it_nothing', all(abs(after[k] - was[k]) <= 0.03 for k in ('top', 'middle', 'bend')), said)
    # the scene whose curve is furthest from the first's
    for seed in (8, 21, 5, 11):
        still(b, seed)
        numbers[seed] = read(b)
    other = max(numbers, key=lambda s: abs(numbers[s]['bend'] - numbers[first]['bend']))
    want, old = numbers[other]['bend'], numbers[first]['bend']
    check(f'{tag} a_new_scene_has_its_contrast_soon: two scenes differ', abs(want - old) > 0.2,
          f'seed {first} {old:.3f}, seed {other} {want:.3f}')
    for black in (0, 9):
        still(b, first)
        got = still(b, other, dt=0)  # the scene is new and built, and the step has not followed it yet
        start = read(b)['bend']
        half = steps(b, 15, black=black)['bend']
        later = steps(b, black)['bend'] if black else half
        said = f'bend {start:.3f} -> {half:.3f} at 0.5 s ({later:.3f} 0.5 s after it is seen), its still {want:.3f}'
        print(f'info {tag} new scene, {black} black: {said}', flush=True)
        check(f'{tag} a_new_scene_has_its_contrast_soon{", black first" if black else ""}',
              got['told'][0]['fresh'] and abs(start - old) < 0.05 and abs(half - want) <= 0.2, said)


def new_size(b, tag):
    sizes = f"""(async () => {{ const {{ mapSizes }} = await import(new URL('assets/themes/voidgarden/tsl/contrast.js', document.baseURI).href);
      const d = {D}; const t = d.post().aaTarget; const got = (await d.layerCtx().chain.contrast()).sizes; const want = mapSizes(t.width, t.height);
      return {{ w: t.width, h: t.height, got, want: {{ ...want, place: want.near }} }}; }})()"""
    for w, h in ((1280, 800), (390, 844)):
        b.resize(w, h)

        def followed():
            s = longer(b, sizes)
            return s if (s['w'] > s['h']) == (w > h) and s['got'] == s['want'] else None
        got = poll(followed, vb.START_S, 2.0)
        check(f'{tag} the_maps_follow_a_new_size: {w} x {h}', bool(got), str(got or longer(b, sizes)))


def left_while_compiling(b, tag):
    for _ in range(10):
        b.page('(async () => { await __core.remount(); return 1; })()')
        time.sleep(0.2)
    b.page('(async () => { await __core.remount(); return 1; })()')
    up = poll(lambda: b.page(f'{D}.perf()?.draws') > 2, vb.START_S, 0.5)
    b.page('(async () => { await __core.remount(); return 1; })()')
    time.sleep(3)
    found = vb.logs(b)
    check(f'{tag} a_page_left_while_it_compiles_says_nothing', bool(up) and found == [], str(found[:4]))


def reach_group(b, d, cell, tag, seen):
    open_page(b, d, cell, 'part:break', seen)
    reaches_the_picture(b, tag)


def hue_group(b, d, cell, tag, seen):
    open_page(b, d, cell, 'pal:colour', seen)
    freeze(b)
    turns_all_the_way(b, tag)


GROUPS = {'reach': reach_group, 'hue': hue_group}


def named_cell(cell):
    """Only the groups of `--only=`, and what the console said."""
    tag = f'[{vb.engine}-{cell}]'
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell, size=SIZE)
    seen = {'open': False, 'logs': []}
    try:
        vb.forget(b, d)
        for group in ONLY:
            GROUPS[group](b, d, cell, tag, seen)
        found = seen['logs'] + vb.logs(b)
        check(f'{tag} no console error or warning, no CSP violation, no page error', found == [], str(found[:4]))
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


def one_cell(cell):
    tag = f'[{vb.engine}-{cell}]'
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell, size=SIZE)
    b.preload(BUILDS)
    seen = {'open': False, 'logs': []}
    try:
        vb.forget(b, d)
        for name, seed, words in STILLS:
            open_page(b, d, cell, words, seen)
            at = f'{tag} [{name}]'
            if name == 'underwater':
                off, both = underwater(b, tag, seed)
            else:
                freeze(b)
                told, plain, off, both = pictures(b, tag, name, seed)
                if 'contrast:off' in words:
                    apart = np.abs(plain - picture(still(b, seed, on=False)['png'])).mean()
                    check(f'{at} the_layer_tells_it_the_frame: the word off holds it', told_still(told, on=False) and apart < 0.5,
                          f'{told}, {apart:.3f}')
            lights_hold(at, off, both, haze=name == 'ground')
            colours_stay(at, off, both)
            details_stay(at, off, both)
            order_stays(at, off, both)
            hits_as_they_came(b, tag, name)
            one, kept = one_of(b, tag, name)
            keeps_one(at, one, kept)
            if name == 'ground':
                still(b, seed)
                b.page(f"""(() => {{ const u = {D}.layerCtx().u; for (const k of ['colAccent', 'colA', 'colB']) u[k].value.setRGB(0.216, 0.216, 0.216);
                  return 1; }})()""")
                grey, _ = one_of(b, tag, 'grey')
                n = read(b)
                p95 = np.percentile(oklab(grey)[..., 0], 95)
                finite = all(np.isfinite(x) for x in [n['top'], n['middle'], n['bend'], *n['kept']])
                check(f'{tag} a_grey_cover_stays_lit', p95 > 0.5 and finite, f'95th {p95:.3f}, {n}')
        name, seed, words = NOIR
        open_page(b, d, cell, words, seen)
        freeze(b)
        told, plain, _, _ = pictures(b, tag, name, seed)
        one, kept = one_of(b, tag, name)
        apart = np.abs(plain - one).mean()
        check(f'{tag} [noir] the_layer_tells_it_the_frame: the word one holds it', told_still(told, one=1) and apart < 0.5,
              f'{told}, {apart:.3f}')
        keeps_one(f'{tag} [noir]', one, kept)
        for group in GROUPS:
            GROUPS[group](b, d, cell, tag, seen)
        open_page(b, d, cell, 'fps', seen)
        freeze(b)
        black_and_new(b, tag)
        open_page(b, d, cell, 'fps', seen)
        b.page(TOOLS)
        new_size(b, tag)
        b.resize(*SIZE)
        left_while_compiling(b, tag)
        found = seen['logs'] + vb.logs(b)
        check(f'{tag} no console error or warning, no CSP violation, no page error', found == [], str(found[:4]))
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one_name in CELLS:
    (named_cell if ONLY else one_cell)(one_name)
vb.done('voidgarden_contrast.py')
