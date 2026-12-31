/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the irregular panes, the `voronoi` lens (layers/lens-panes.js, tsl/lens-panes.js): the music plays a window of coloured glass. The lens's own
// shader text is worked out on numbers under the real director (fixtures/lens-numbers.mjs). The panes are never still, and move faster with the music's
// energy; a bar's start swings them on to other neighbours, and they settle; more and smaller ones open as the music gets denser, on a bar's word and with no
// jump, at least eight of them across a shape unless they are at their least width; a kick lights single panes whole, others each time, in the scene's
// three colours; a snare's front runs outward from where it lands, along a strip from its end. Nothing is washed to white and nothing lies on black. A pane
// is one whole piece of the picture, read once, also under the cover's glass, and nearly every pixel finds the pane that is truly its own. The slots go
// their own ways, Calm moves half as much and Still nothing, a still is the live picture's first moment, and the frame rate changes nothing.
// Run: node voidgarden-lens-panes.mjs [part of a case's name]; `VG_THEME` points at another copy of the theme.
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { apart, changed, lensOn, middle, share } from './fixtures/lens-numbers.mjs';
import { single } from './fixtures/tsl-numbers.mjs';
import { cases, failed, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { fitShape, shapeSdf } = await import(`${THEME}layers/lens.js`);
const { PANES } = await import(`${THEME}layers/lens-panes.js`).catch(() => ({ PANES: null }));
const { PANE, pitchOf } = await import(`${THEME}tsl/lens-panes.js`).catch(() => ({ PANE: null }));
const only = process.argv[2] ?? '';
const { tried } = cases();
const ok = (name, fn) => { if (name.includes(only)) tried(name, fn); };
const okLater = async (name, fn) => {
  if (!name.includes(only)) return;
  const said = await fn().then(() => null, (e) => e);
  tried(name, () => { if (said) throw said; });
};

const { screen, player: playerOf, net: netOf } = await lensOn(THEME, 'voronoi');
/** (the lens itself stands still, so what moves is its panes) */
const player = (more) => playerOf({ anchor: { x: 0.5, y: 0.5 }, ...more });
const W = 960;
const H = 600;
const GREY = [0.4, 0.4, 0.4];
/** One colour under the glass: what is seen is the glass's own. */
const grey = screen(W, H, { px: 1, plain: GREY });
const scr = screen(W, H, { px: 1 });
const net = (p, more) => netOf(p, { to: grey, gap: 17, ...more });
const CALM = { energy: 0.12 };
const DENSE = { energy: 1 };
const CLEAR = { bars: false };
const kick = [{ type: 'kick', amp: 1 }];
const snare = [{ type: 'snare', amp: 1 }];
const bright = (c) => Math.max(...c);
const panesOf = (p) => p.lens.state.panes ?? {};

/** Which pane the pixels `gap` apart lie in: a pane reads one whole piece of the picture, so where a pixel reads less its own share of the way is one place
 * for all of a pane, and another for each. `[x, y, place]`, `place` rounded to a thousandth of the picture. */
function panes(p, { gap = 4, to = scr, slot = 0, x0 = 0, x1 = to.w, y0 = 0, y1 = to.h } = {}) {
  to.take(p.lens.state, p.lens.slots);
  const shows = PANE?.shows ?? 0;
  const out = [];
  for (let y = y0 + 2; y < y1; y += gap) {
    for (let x = x0 + 2; x < x1; x += gap) {
      to.count.at = null;
      to.colour(x, y, slot);
      if (to.count.at === null) continue; // (outside the shape)
      const [u, v] = to.count.at;
      out.push([x, y, [u - shows * ((x + 0.5) / to.w), v - shows * ((y + 0.5) / to.h)]]);
    }
  }
  return out;
}
const keyOf = ([u, v]) => `${Math.round(u * 5000)},${Math.round(v * 5000)}`;
/** The panes of a map of `panes`: by key, the pixels of each. */
function groups(map) {
  const by = new Map();
  for (const q of map) { const k = keyOf(q[2]); if (!by.has(k)) by.set(k, []); by.get(k).push(q); }
  return by;
}
/** The mean side of a pane in pixels, over the whole picture less its rim (where the picture is mirrored). */
function side(p, { to = scr, gap = 5 } = {}) {
  const map = panes(p, { to, gap, x0: to.w * 0.3, x1: to.w * 0.7, y0: to.h * 0.2, y1: to.h * 0.8 });
  return Math.sqrt((map.length * gap * gap) / groups(map).size);
}

/** No frame of a move stands out of the two beside it (`moved`: what each one changes, a share of the picture). */
function assertSmooth(moved) {
  for (let i = 1; i < moved.length - 1; i++) {
    const beside = Math.max(moved[i - 1], moved[i + 1]);
    assert.ok(moved[i] < 1.6 * beside + 0.04, `frame ${i} changes ${(100 * moved[i]).toFixed(1)} % of the picture, those beside it ${(100 * beside).toFixed(1)} %`);
  }
}

// ---- the cases

ok('the_panes_are_never_still_and_faster_with_energy', () => {
  const moved = [CALM, DENSE].map((music) => {
    const p = player().run(4, music);
    p.run(1.2, { ...music, ...CLEAR }); // (a bar's swing is over)
    const was = net(p);
    p.run(0.4, { ...music, ...CLEAR });
    return share(was, net(p), 0.03);
  });
  assert.ok(moved[0] > 0.04, `in 0.4 s of a calm part ${(100 * moved[0]).toFixed(1)} % of the picture moves`);
  assert.ok(moved[1] > 1.5 * moved[0], `calm ${(100 * moved[0]).toFixed(1)} %, dense ${(100 * moved[1]).toFixed(1)} %`);
});

ok('a_bar_swings_them_on_with_no_jump_and_they_settle', () => {
  const p = player().run(4 - 5 / 60, CALM); // (the bar's own frame has some before it)
  const pace = [];
  const jumps = [];
  let was = net(p, { gap: 36 });
  let mark = was;
  p.run(1.8, CALM, (t) => {
    const now = net(p, { gap: 36 });
    jumps.push(share(was, now, 0.03));
    was = now;
    if (Math.round(t * 60) % 12 === 11) { pace.push(share(mark, now, 0.03)); mark = now; }
  });
  assert.ok(Math.max(...pace) > 2 * pace.at(-1), `a fifth of a second changes ${pace.map((v) => (100 * v).toFixed(0)).join(', ')} % of the picture`);
  assert.ok(pace[1] > 0.12, `the swing moves ${(100 * pace[1]).toFixed(0)} %`);
  assertSmooth(jumps);
});

ok('the_swing_gives_panes_other_neighbours', () => {
  // (each pane is followed from frame to frame, by where it reads)
  const p = player().run(4 - 1 / 60, CALM);
  const spot = { gap: 6, x0: 360, x1: 600, y0: 210, y1: 390 };
  let names = new Map();
  let next = 0;
  const look = () => {
    const map = panes(p, spot);
    const fresh = new Map();
    for (const [k, list] of groups(map)) {
      const [u, v] = list[0][2];
      let best = null;
      let near = 0.006;
      for (const [name, [a, b]] of names) { const d = Math.hypot(a - u, b - v); if (d < near) { near = d; best = name; } }
      fresh.set(k, [best ?? next++, [u, v]]);
    }
    names = new Map([...fresh.values()]);
    const at = new Map(map.map(([x, y, w]) => [`${x},${y}`, fresh.get(keyOf(w))[0]]));
    const pairs = new Set();
    for (const [x, y] of map) for (const [dx, dy] of [[6, 0], [0, 6]]) { const [a, b] = [at.get(`${x},${y}`), at.get(`${x + dx},${y + dy}`)]; if (b !== undefined && a !== b) pairs.add(a < b ? `${a}-${b}` : `${b}-${a}`); }
    return { pairs, here: new Set(at.values()) };
  };
  const first = look();
  let last = null;
  p.run(1, CALM, () => { last = look(); });
  const both = [...last.pairs].filter((q) => q.split('-').every((k) => first.here.has(Number(k))));
  const other = both.filter((q) => !first.pairs.has(q)).length / both.length;
  assert.ok(both.length > 60, `${both.length} pairs followed`);
  assert.ok(other > 0.08, `${(100 * other).toFixed(0)} % of the neighbours are new`);
});

ok('more_and_smaller_panes_as_the_music_gets_denser_on_a_bar_s_word', () => {
  const p = player().run(6, CALM);
  const large = side(p);
  p.run(6, { ...DENSE, ...CLEAR });
  assert.ok(Math.abs(side(p) / large - 1) < 0.06, 'they change with no bar');
  p.run(9, DENSE);
  const small = side(p);
  assert.ok(large > 1.5 * small, `${large.toFixed(1)} pixels wide in a calm part, ${small.toFixed(1)} in a dense one`);
  assert.ok(large < 0.042 * H, `the largest are ${(large / H).toFixed(3)} of the height`);
  p.run(12, CALM);
  assert.ok(Math.abs(side(p) / large - 1) < 0.08, 'they do not come back');
});

ok('panes_open_and_close_with_no_jump', () => {
  for (const [from, to] of [[CALM, DENSE], [DENSE, CALM]]) {
    const p = player().run(from === CALM ? 6 : 10, from);
    let was = null;
    const moved = [];
    p.run(4.5, to, () => {
      // (from the frame before they begin to the one after they end)
      const now = panesOf(p).open % 1 > 0 || was?.on ? net(p, { gap: 36 }) : null;
      if (was?.at && now) moved.push(share(was.at, now, 0.08));
      was = { at: now ?? (moved.length ? null : net(p, { gap: 36 })), on: panesOf(p).open % 1 > 0 };
    });
    assert.ok(moved.length > 60, `they open for ${moved.length} frames`);
    assertSmooth(moved);
  }
});

ok('panes_of_different_sizes_stand_side_by_side', () => {
  for (const music of [CALM, DENSE]) {
    const p = player().run(9, music);
    const map = panes(p, { gap: 4, x0: 300, x1: 660, y0: 150, y1: 450 });
    const sides = [...groups(map).values()].map((l) => Math.sqrt(l.length)).sort((a, b) => a - b);
    const [little, great] = [0.15, 0.85].map((q) => sides[Math.floor(q * sides.length)]);
    assert.ok(sides.length > 40 && great > 1.4 * little, `${sides.length} panes: ${little.toFixed(1)} to ${great.toFixed(1)}`);
  }
});

ok('a_pane_is_as_wide_as_the_lens_reckons', () => {
  for (const music of [CALM, DENSE]) {
    const p = player().run(8, music);
    const st = p.lens.state;
    const reckoned = PANE.side[st.panes.open] * pitchOf(st, H) * H;
    assert.ok(Math.abs(side(p, { gap: 4 }) / reckoned - 1) < 0.08, `${side(p, { gap: 4 }).toFixed(2)} pixels, reckoned ${reckoned.toFixed(2)}`);
  }
});

ok('the_panes_keep_their_size_as_the_sphere_they_hang_on_breathes', () => {
  const music = { energy: 0.3, bars: false };
  const p = player({ shape: 'ring', height: 970 }).run(1, { ...music, sphere: { x: 0.5, y: 0.5, r: 0.2 } });
  const h = 970;
  const was = pitchOf(p.lens.state, h);
  p.run(0.1, { ...music, sphere: { x: 0.5, y: 0.5, r: 0.24 } });
  assert.ok(Math.abs(p.lens.state.far / (1.3 * 0.42) - 1) < 1e-9, 'the ring has grown');
  assert.equal(pitchOf(p.lens.state, h), was, 'its panes have not');
});

ok('eight_panes_or_more_lie_across_the_narrow_side_of_every_shape', () => {
  // (the narrow side: twice the deepest a point of the shape lies in it, in a picture 970 high. Where the panes are at their least width, eight pixels and
  // twelve in a calm part, fewer fit: the thinnest bars and arms)
  const TALL = 970;
  const told = [];
  for (const shape of ['band', 'strips', 'letterbox', 'spiral', 'ring', 'concentric', 'diagonal', 'triangle', 'blob', 'star', 'leaf', 'circle', 'arms', 'shards']) {
    for (const music of [CALM, DENSE]) {
      for (let i = 0; i < 12; i++) {
        const p = player({ shape }).run(0.1, music);
        const st = p.lens.state;
        const thin = shape === 'strips' || shape === 'letterbox';
        st.sd = (0.04 + i * 0.381966) % 1;
        st.r = thin ? 0.07 + 0.004 * i : 0.14 + 0.01 * i;
        fitShape?.(st, shape, st.r, st.sd);
        Object.assign(st.panes, { narrow: st.narrow, far: st.far }); // (as a use of this shape begins)
        const at = { cx: 0.5, cy: 0.5, r: st.r, rot: 0, ph: 1.163, sd: st.sd, asp: 1.78 }; // (a strip well on the narrow side of its way)
        let deep = 0;
        for (let y = 0.02; y < 1; y += 0.012) for (let x = 0.003; x < 1; x += 0.004) deep = Math.max(deep, -shapeSdf(shape, x, y, at));
        const wide = PANE ? PANE.side[st.panes.open] * pitchOf(st, TALL) * TALL : 0.09 * TALL;
        const across = (2 * deep * TALL) / wide;
        if (across < 7.5 && wide > (PANE?.least ?? 9) * 1.5) told.push(`${shape} ${music === CALM ? 'calm' : 'dense'} ${st.sd.toFixed(2)}: ${across.toFixed(1)} of ${wide.toFixed(1)} px in ${(2 * deep / st.r).toFixed(2)} r`);
      }
    }
  }
  assert.equal(told.length, 0, `${told.length}: ${told.slice(0, 60).join('; ')}`);
});

ok('a_kick_lights_single_panes_whole_others_each_time_in_three_colours', () => {
  const p = player().run(3, DENSE);
  const lit = [];
  const hues = new Set();
  for (let k = 0; k < 8; k++) {
    p.run(1.3, { ...DENSE, ...CLEAR });
    const was = net(p, { gap: 13 });
    p.step(1 / 60, { ...DENSE, ...CLEAR, hits: kick });
    p.run(0.05, { ...DENSE, ...CLEAR });
    const now = net(p, { gap: 13 });
    const on = now.filter((q, i) => bright(q[2]) > bright(was[i][2]) + 0.25);
    assert.ok(on.length / now.length > 0.02 && on.length / now.length < 0.2, `kick ${k}: ${(100 * on.length / now.length).toFixed(1)} % of the picture is lit`);
    for (const [, , c] of on) hues.add(c.indexOf(bright(c)) === 2 ? 'blue' : c[1] > 0.6 * c[0] ? 'yellow' : 'red');
    const where = new Set(groups(panes(p, { gap: 13, to: grey }).filter((q, i) => on.some(([x, y]) => x === q[0] && y === q[1]))).keys());
    lit.push({ where, on: new Set(on.map(([x, y]) => `${x},${y}`)) });
    p.run(1.3, { ...DENSE, ...CLEAR });
    const after = net(p, { gap: 13 });
    assert.ok(after.filter((q) => bright(q[2]) > 0.75).length <= was.filter((q) => bright(q[2]) > 0.75).length + 3, 'they stay lit');
  }
  assert.equal(hues.size, 3, `colours: ${[...hues]}`);
  const both = [...lit[0].on].filter((q) => lit[1].on.has(q)).length;
  assert.ok(both < 0.4 * Math.min(lit[0].on.size, lit[1].on.size), 'the next kick lights the same panes');
});

ok('a_snare_sends_a_front_outward_from_where_it_lands', () => {
  // (two windows under the same song, the snare in one of them only: what differs is the front)
  const at = new Set();
  const [p, quiet] = [player().run(3, CALM), player().run(3, CALM)];
  const both = (seconds) => { p.run(seconds, { ...CALM, ...CLEAR }); quiet.run(seconds, { ...CALM, ...CLEAR }); };
  const lit = () => { const [a, b] = [net(p, { gap: 20 }), net(quiet, { gap: 20 })]; return a.filter((q, i) => bright(q[2]) > bright(b[i][2]) + 0.06); };
  const points = net(p, { gap: 20 }).length;
  for (let k = 0; k < 4; k++) {
    p.step(1 / 60, { ...CALM, ...CLEAR, hits: snare });
    quiet.step(1 / 60, { ...CALM, ...CLEAR });
    const [x0, y0] = panesOf(p).at ?? [0, 0];
    at.add(`${x0.toFixed(2)},${y0.toFixed(2)}`);
    const front = [];
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      both(3 / 60);
      const on = lit();
      for (const [x, y] of on) seen.add(`${x},${y}`);
      if (on.length > 12) front.push(on.reduce((s, [x, y]) => s + Math.hypot((x + 0.5 - W / 2) / H - x0, (H / 2 - y - 0.5) / H - y0), 0) / on.length);
    }
    assert.ok(seen.size > 0.7 * points, `${(100 * seen.size / points).toFixed(0)} % of the picture is reached`);
    assert.ok(front.length >= 5 && front.at(-1) > front[0] + 0.4, `it runs from ${front[0]?.toFixed(2)} to ${front.at(-1)?.toFixed(2)} heights`);
    for (let i = 1; i < front.length; i++) assert.ok(front[i] > front[i - 1], `it runs back: ${front.map((v) => v.toFixed(2))}`);
    both(0.7);
    assert.equal(lit().length, 0, 'it stays');
  }
  assert.equal(at.size, 4, 'it always lands in one place');
});

ok('the_lead_is_dark_not_black_and_stays_so_as_a_front_passes', () => {
  const p = player().run(3, CALM);
  p.run(1.2, { ...CALM, ...CLEAR });
  // (the darkest twentieth of four lines across the picture, against their middle)
  const line = () => { grey.take(p.lens.state, p.lens.slots); const out = []; for (let y = 60; y < H; y += 150) for (let x = 0; x < W; x++) out.push(bright(grey.colour(x, y))); out.sort((a, b) => a - b); return [out[Math.floor(0.05 * out.length)], middle(out), out[Math.floor(0.85 * out.length)]]; };
  const [lead, glass, high] = line();
  assert.ok(lead < 0.45 * glass, `the lead is ${lead.toFixed(2)}, the glass ${glass.toFixed(2)}`);
  assert.ok(lead > 0.03, 'the lead is black');
  p.step(1 / 60, { ...CALM, ...CLEAR, hits: snare });
  let most = 0;
  let lit = 0;
  for (let i = 0; i < 9; i++) {
    p.run(3 / 60, { ...CALM, ...CLEAR });
    most = Math.max(most, line()[2] / high);
    // (and the same where the front is: in the pieces of those lines that it lights)
    for (let y = 60; y < H; y += 150) {
      for (let x = 0; x < W; x += 80) {
        const piece = Array.from({ length: 80 }, (_, k) => bright(grey.colour(x + k, y))).sort((a, b) => a - b);
        if (piece[40] < 1.15 * glass) continue;
        lit++;
        assert.ok(piece[1] < 0.35 * piece[40], `where the front is the lead is ${piece[1].toFixed(2)}, the glass ${piece[40].toFixed(2)}`);
      }
    }
  }
  assert.ok(lit > 20, `it lights ${lit} pieces`);
  assert.ok(most > 1.2, `the brightest glass is ${most.toFixed(2)} of what it was`);
});

ok('along_a_strip_a_front_runs_from_its_end', () => {
  for (const sd of [0.1, 0.45, 0.8]) {
    const p = player({ shape: 'strips' }).run(0.1, CALM);
    p.lens.state.sd = sd;
    p.run(0.5, { ...CALM, ...CLEAR });
    p.step(1 / 60, { ...CALM, ...CLEAR, hits: snare });
    const r = panesOf(p);
    const y = (r.at?.[1] ?? 0) + p.lens.state.cy;
    const x = (r.at?.[0] ?? 0) / 1.6 + p.lens.state.cx;
    assert.ok(Math.abs(y) < 0.01 || Math.abs(y - 1) < 0.01, `it lands ${y.toFixed(2)} up`);
    // (the strip's own side of the picture)
    const strip = [0.02, 0.98].map((side) => { let deep = 1; for (let v = 0.05; v < 1; v += 0.1) deep = Math.min(deep, shapeSdf('strips', side, v, { r: 0.09, sd, ph: 0, asp: 1.6 })); return deep; });
    assert.ok(strip[0] < strip[1] === x < 0.5, `it lands at ${x.toFixed(2)}, the strips lie ${strip.map((v) => v.toFixed(2))} off the left and the right`);
  }
});

ok('nothing_is_washed_white_and_nothing_lies_on_black', () => {
  // (a light picture, a kick on every beat, a snare on two of them, everything lit)
  const light = screen(W, H, { px: 1, plain: [0.75, 0.75, 0.75] });
  const p = player().run(4, { ...DENSE, kick: 1, kicks: [0, 1, 2, 3], snares: [1, 3] });
  let white = 0;
  let mean = 0;
  let steps = 0;
  p.run(1, { ...DENSE, kick: 1, kicks: [0, 1, 2, 3], snares: [1, 3] }, (t) => {
    if (Math.round(t * 60) % 5) return;
    const now = net(p, { gap: 20, to: light });
    white = Math.max(white, now.filter(([, , c]) => Math.min(...c) > 0.93).length / now.length);
    mean += now.reduce((s, [, , c]) => s + (c[0] + c[1] + c[2]) / 3, 0) / now.length;
    steps++;
  });
  assert.ok(white < 0.04, `${(100 * white).toFixed(1)} % of a light picture turns white`);
  assert.ok(mean / steps < 0.8, `a light picture of 0.75 is ${(mean / steps).toFixed(2)} on the whole`);
  const calm = net(player().run(5, CALM), { gap: 7 });
  const dark = calm.filter(([, , c]) => bright(c) < 0.5 * GREY[0]).length / calm.length;
  assert.ok(dark > 0.03 && dark < 0.2, `the lead takes ${(100 * dark).toFixed(1)} % of the picture`);
  assert.ok(calm.every(([, , c]) => bright(c) > 0.03), 'something is black');
  const level = calm.reduce((s, [, , c]) => s + (c[0] + c[1] + c[2]) / 3, 0) / calm.length;
  assert.ok(Math.abs(level / GREY[0] - 1) < 0.2, `a grey of ${GREY[0]} is ${level.toFixed(2)} through the glass`);
});

ok('the_tints_are_varied_in_the_scene_s_three_colours', () => {
  const kinds = { blue: 0, red: 0, yellow: 0 };
  let clear = 0;
  let all = 0;
  for (const [, , c] of net(player().run(5, DENSE))) {
    if (bright(c) < 0.6 * GREY[0]) continue; // (the lead)
    all++;
    kinds[c[2] > c[0] ? 'blue' : c[1] > 0.85 * c[0] ? 'yellow' : 'red']++;
    if (Math.min(...c) / bright(c) > 0.7) clear++;
  }
  for (const [k, v] of Object.entries(kinds)) assert.ok(v / all > 0.12, `${k}: ${(100 * v / all).toFixed(0)} %`);
  assert.ok(clear / all > 0.1 && clear / all < 0.6, `${(100 * clear / all).toFixed(0)} % are nearly clear`);
});

ok('a_pane_is_one_piece_of_the_picture_read_once_and_larger', () => {
  const p = player().run(2, CALM);
  scr.take(p.lens.state, p.lens.slots);
  scr.count.reads = 0;
  scr.colour(100, 100);
  assert.ok(scr.count.reads <= 2, `${scr.count.reads} reads`);
  assert.ok(PANE.shows < 0.9 && PANE.shows > 0.5);
  // (every pane of many pixels reads one place less its share of the way)
  const by = groups(panes(p, { gap: 4, x0: 300, x1: 660, y0: 150, y1: 450 }));
  const small = [...by.values()].filter((l) => l.length < 4).length;
  assert.ok(small < 0.2 * by.size, `${small} of ${by.size} pieces are crumbs`);
});

ok('a_pane_has_one_tint_as_the_card_counts_too', () => {
  // (a card keeps 32 bits: a number worked out from two sides is two numbers there, and far from the lens's middle a pane would wear two tints)
  single(true);
  try {
    const [w, h] = [1920, 1080];
    const to = screen(w, h, { plain: [0.5, 0.5, 0.5] });
    const p = player({ aspect: w / h, height: h }).run(9.3, DENSE);
    to.take(p.lens.state, p.lens.slots);
    let cuts = 0;
    let rows = 0;
    for (let y = 30; y < h; y += 14) {
      for (const from of [90, 1590]) {
        const line = Array.from({ length: 240 }, (_, i) => {
          const c = to.colour(from + i, y);
          return { c, at: [to.count.at[0] * w - PANE.shows * (from + i), to.count.at[1] * h - PANE.shows * y] };
        });
        // a clean cut: two pixels of one colour beside two of another, all four in one pane and none of them lead
        for (let i = 3; i < 240; i++) {
          const [a, b, c, d] = line.slice(i - 3, i + 1);
          if ([a, b, c].some((q) => Math.hypot(q.at[0] - d.at[0], q.at[1] - d.at[1]) > 0.5)) continue;
          rows++;
          if (apart(b.c, c.c) > 0.04 && apart(a.c, b.c) < 0.01 && apart(c.c, d.c) < 0.01 && bright(b.c) > 0.2 && bright(c.c) > 0.2) cuts++;
        }
      }
    }
    assert.ok(rows > 12000, `${rows} rows of four`);
    assert.equal(cuts, 0, `${cuts} clean cuts through a pane`);
  } finally {
    single(false);
  }
});

ok('nearly_every_pixel_finds_its_own_pane', () => {
  // (a pane has straight sides and no dent: what lies halfway between two of its pixels is its own; a pixel that found another pane breaks that)
  for (const [music, seconds] of [[CALM, 6], [DENSE, 9]]) {
    const p = player().run(seconds, music);
    const map = panes(p, { gap: 2, x0: 380, x1: 580, y0: 200, y1: 400 });
    const at = new Map(map.map(([x, y, w]) => [`${x},${y}`, keyOf(w)]));
    let off = 0;
    let all = 0;
    for (const [k, list] of groups(map)) {
      for (let i = 0; i < list.length; i++) {
        const [a, b] = [list[i], list[(i * 7 + 3) % list.length]];
        if ((a[0] + b[0]) % 4 !== 0 || (a[1] + b[1]) % 4 !== 0) continue;
        all++;
        if (at.get(`${(a[0] + b[0]) / 2},${(a[1] + b[1]) / 2}`) !== k) off++;
      }
    }
    assert.ok(all > 1000, `${all} pairs`);
    assert.ok(off / all < 0.01, `${(100 * off / all).toFixed(2)} % of the pixels between two of a pane are not its own`);
  }
});

ok('under_the_cover_s_glass_a_pane_shows_one_whole_piece_of_the_picture', () => {
  const p = player().run(2, CALM);
  const spots = [...groups(panes(p, { gap: 5, x0: 340, x1: 620, y0: 200, y1: 400 })).values()].filter((l) => l.length > 5).slice(0, 12).map((l) => [l[0], l.at(-1)]);
  const read = (glass) => {
    p.lens.state.glass = glass;
    scr.take(p.lens.state, p.lens.slots);
    return spots.map((two) => two.map(([x, y]) => { scr.colour(x, y); return scr.count.at; }));
  };
  const [plain, glass] = [read(undefined), read({ n: 6, k: 1, turn: 0.4 })];
  p.lens.state.glass = undefined;
  let moved = 0;
  spots.forEach((_, i) => {
    for (const c of [0, 1]) assert.ok(Math.abs((glass[i][1][c] - glass[i][0][c]) - (plain[i][1][c] - plain[i][0][c])) < 1e-6, 'a pane is torn');
    moved = Math.max(moved, Math.hypot(glass[i][0][0] - plain[i][0][0], glass[i][0][1] - plain[i][0][1]));
  });
  assert.ok(spots.length > 6 && moved > 0.05, 'the glass folds nothing');
});

ok('the_slots_go_their_own_ways', () => {
  const three = [0, 1, 2].map((i) => {
    const p = player().run(0.1, CALM);
    p.lens.state.sd = [0.1, 0.45, 0.8][i];
    return p.run(2, CALM);
  });
  const slots = three.map((p) => p.lens.state);
  const draw = () => {
    grey.take(slots[0], [slots[1], slots[2]]);
    return [0, 1, 2].map((slot) => { const out = []; for (let y = 4; y < H; y += 27) for (let x = 4; x < W; x += 27) out.push([x, y, grey.colour(x, y, slot)]); return out; });
  };
  const apartAll = (d, by) => [[0, 1], [0, 2], [1, 2]].map(([a, b]) => share(d[a], d[b], by));
  for (const v of apartAll(draw(), 0.05)) assert.ok(v > 0.3, `at rest ${v.toFixed(2)}`);
  for (const p of three) { p.step(1 / 60, { ...CALM, hits: snare }); p.run(0.2, CALM); }
  for (const v of apartAll(draw(), 0.1)) assert.ok(v > 0.3, `under a snare ${v.toFixed(2)}`);
});

ok('at_calm_half_as_much_at_still_nothing', () => {
  const most = (level) => {
    const p = player({ level }).run(4 - 1 / 60, CALM);
    const from = panesOf(p).way ?? 0;
    p.run(1.5, CALM);
    const way = (panesOf(p).way ?? 0) - from;
    p.step(1 / 60, { ...CALM, ...CLEAR, hits: kick });
    p.run(0.05, { ...CALM, ...CLEAR });
    return { way, high: panesOf(p).lift ?? 0 };
  };
  const [full, calm] = [1, 0.5].map(most);
  assert.ok(full.way > 1 && Math.abs(calm.way / full.way - 0.5) < 0.05, `the way: ${full.way.toFixed(2)}, ${calm.way.toFixed(2)}`);
  assert.ok(full.high > 0.8 && Math.abs(calm.high / full.high - 0.5) < 0.05, `lit: ${full.high.toFixed(2)}, ${calm.high.toFixed(2)}`);
  const p = player({ level: 0 }).run(5, CALM);
  const was = net(p);
  p.run(8, { ...DENSE, kick: 1, kicks: [0, 1, 2, 3], snares: [1, 3] });
  assert.equal(changed(was, net(p), 0.0001).length, 0, 'at Still something moves');
});

ok('the_same_song_and_seed_give_the_same_picture_at_any_rate_and_a_still_is_its_first_moment', () => {
  const song = { kicks: [0, 1, 2, 3], snares: [1, 3] };
  const at = (rate) => {
    const p = player({ rate });
    for (const energy of [0.1, 1, 0.5]) p.run(4.05, { ...song, energy });
    return p;
  };
  const [a, b, c] = [at(60), at(60), at(240)];
  assert.equal(changed(net(a), net(b), 0).length, 0);
  // (at another rate a beat falls up to a frame earlier: a hair's breadth of way)
  const way = (p) => ['way', 'fine', 'open'].map((k) => panesOf(p)[k]);
  assert.ok(way(a).every((v, i) => Math.abs(v - way(c)[i]) < 0.05), `at 60 a second ${way(a)}, at 240 ${way(c)}`);
  for (const music of [CALM, DENSE]) {
    const live = player();
    live.step(1e-6, music);
    const still = player();
    still.step(0, { ...music, still: true });
    assert.ok(share(net(live), net(still), 0.001) === 0 && net(still).length > 100);
    const again = player();
    again.step(0, { ...music, still: true });
    again.step(0, { ...music, still: true });
    assert.equal(changed(net(still), net(again), 0).length, 0, 'a still drawn twice is another');
  }
});

ok('the_song_s_own_kick_and_snare_play_it_also_when_the_lens_hangs_on_a_cable', () => {
  const p = player().run(1, CALM);
  p.lens.step(1 / 60, { events: [], hits: kick, energy: 0.1, vj: null });
  p.lens.step(0.05, { events: [], hits: [], energy: 0.1, vj: null });
  assert.ok(panesOf(p).lift > 0.8);
  p.lens.step(1 / 60, { events: [], hits: snare, energy: 0.1, vj: null });
  assert.ok(panesOf(p).wave >= 0);
});

ok('in_a_roll_the_fronts_and_the_kicks_go_on', () => {
  const p = player().run(1, CALM);
  let high = 0;
  let fronts = 0;
  let longest = 0;
  for (let i = 0; i < 120; i++) {
    p.step(1 / 60, { ...CALM, ...CLEAR, hits: [...kick, ...snare] });
    const r = panesOf(p);
    high = Math.max(high, r.lift ?? 0);
    if (r.wave === 0) fronts++;
    longest = Math.max(longest, r.wave ?? 0);
  }
  assert.ok(high > 0.6, `they are lit to ${high.toFixed(2)}`);
  assert.ok(fronts >= 4 && fronts <= 6 && longest > (PANES?.nextS ?? 1) * 0.95, `${fronts} fronts in two seconds, the longest ${longest.toFixed(2)} s`);
});

ok('a_reset_starts_the_window_anew_in_every_slot', () => {
  const p = player();
  for (const st of [p.lens.state, ...p.lens.slots]) Object.assign(st, { name: 'voronoi', on: true });
  p.run(6, { ...DENSE, kicks: [0, 1, 2, 3], snares: [1, 3] });
  p.step(1 / 60, { ...DENSE, hits: snare });
  p.lens.reset(3);
  p.lens.force('voronoi', 'full');
  for (const st of p.lens.slots) Object.assign(st, { name: 'voronoi', on: true });
  p.step(1 / 60, { ...CALM, ...CLEAR });
  for (const [i, st] of [p.lens.state, ...p.lens.slots].entries()) {
    const r = st.panes;
    assert.ok(r.way < 0.01 && r.first === 0 && r.wave === -1 && r.lift === 0 && r.open === 0, `slot ${i + 1}: ${JSON.stringify(r)}`);
  }
});

ok('a_number_that_is_none_does_not_stop_it', () => {
  for (const bad of [{ energy: NaN }, { energy: 0.12, flux: NaN }, { energy: Infinity }]) {
    const p = player().run(3, CALM);
    p.lens.step(1 / 60, { flux: 0.1, vj: null, ...bad });
    p.run(10, DENSE);
    assert.equal(panesOf(p).open, 1, `after ${JSON.stringify(bad)}`);
    assert.ok(net(p, { gap: 40 }).every(([, , c]) => c.every(Number.isFinite)));
  }
});

await okLater('the_layer_hands_over_the_panes_and_the_song_s_own_hits', async () => {
  globalThis.location = { search: '?vg-debug=lens:voronoi,shape:full' };
  const three = await import(`${THEME}vendor/three.webgpu.js`);
  const tsl = await import(`${THEME}vendor/three.tsl.js`);
  const { createLayers } = await import(`${THEME}layers.js`);
  const size = [1280, 720];
  const layers = createLayers(bareGpu(three, tsl, 'webgpu', { renderer: { getDrawingBufferSize: (v) => v.set(...size) } }), { seed: 3 });
  layers.build(3);
  const layer = layers.list.find((l) => l.name === 'post');
  const { state } = layer.lens;
  const { uniforms } = layer.post;
  const v = uniforms.lens.mosaic?.v ?? [];
  const groove = { kick: 0, snare: 0, hat: 0, energy: 0.1, bar: 0, down: 0 };
  const cabled = { cabled: true, events: [], director: { groove }, u: { bass: 0.1, mid: 0.1 } };
  const step = (events) => layer.update({
    t: 1, dt: 1 / 60, u: { calm: 0, frost: 0, static: 0, tear: 0, flat: 0.2, flux: 0, loud: 0.1, bass: 0.1, mid: 0.1 }, budget: { grit: true, bloom2: true, q: 1 }, events, cues: {},
    director: { groove, bpm: 120, beat: 1, section: 'build', hits: [0, 0, 0] }, section: 'build', seed: 3, palette: ['#7fe0ff', '#ff7a4d'], glass: cabled,
  });
  step([]);
  assert.equal(state.name, 'voronoi');
  const pitch = () => v[0].value.x;
  assert.ok(Math.abs(pitch() * pitchOf(state, 720) - 1) < 1e-9, 'the panes in the shader are not as large as here');
  const was = v[4].value.w;
  size.splice(0, 2, 2560, 1440);
  layer.refit();
  assert.ok(Math.abs(v[4].value.w / was - 2) < 1e-6, 'a new size of the picture leaves them as they were');
  step([{ type: 'snare', amp: 1 }]);
  assert.ok(v[2].value.x >= 0, 'the song\'s snare sends no front');
  step([{ type: 'kick', amp: 1 }]);
  for (let i = 0; i < 3; i++) step([]);
  assert.ok(v[2].value.z > 0.5, 'the song\'s kick lights none');
  layers.dispose?.();
});

if (failed > 0) { console.log(`voidgarden-lens-panes: ${failed} failed`); process.exit(1); }
console.log(`voidgarden-lens-panes: ${n} cases ok`);
