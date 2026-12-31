/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The irregular panes in TSL (the `voronoi` style of tsl/lens.js): the picture behind a window of coloured glass in thin dark lead. layers/lens-panes.js
// says what the music does to it. A pane is all that lies nearest to its middle, less a pane's own weight, so its sides are straight and panes of very
// different sizes stand side by side. The middles are those of a square lattice and of the centres of its squares, each going round a place of its own;
// the ones in the squares' centres weigh so little in a calm part that they have no room, and open one after another between the others. Each pane shows
// the picture a little larger and from a place of its own, so what moves behind the window breaks along the lead, in a tint of one of the scene's colours.
//
// A pixel looks at four middles (five while the panes open), not at all eighteen about it: at rest fewer than three in a thousand would find another pane.
//
//   PANE                     the numbers
//   pitchOf(st, h)           the lattice's pitch for the slot state `st` in a picture `h` pixels high
//   writePanes(U, state, slots, frame)   puts the director's slots that wear this style into the mosaic's plain vec4 uniforms `U` (a slot wears one style, so
//                            the two never meet; after `writeMosaic`): `frame` as there
//   panesStyle(env)          writes the style into `env.lc`: `S`, `U` (the mosaic's uniforms: `v`, and in `all` the scene's three colours at full light), `slot`,
//                            `d` (the pixel from the lens's middle: heights, y up), `suv`, `asp`, `toUV` (such a point in the picture), `read`, `folded` and `lc` as the mosaic's

import { girthOf } from '../layers/bands.js';
import { rv } from '../layers/lens-forms.js';
import { PANES } from '../layers/lens-panes.js';
import { frac, lerp } from '../num.js';
import { SLOT, pick } from './lens-mosaic.js';

export const PANE = Object.freeze({
  /** The lattice's pitch in heights, coarse and fine, and how much a use's seed takes from it or adds; a pane is on the whole 0.95 of it wide where
   * the glass is coarse and 0.66 where it is fine. */
  pitch: Object.freeze([0.032, 0.0275]),
  seeds: 0.1,
  side: Object.freeze([0.95, 0.66]),
  /** The least panes across a shape's narrow side, a strip's narrow side in shares of its own width, and the least width of a fine pane in pixels. */
  across: 8,
  strip: 0.65,
  least: 8,
  /** How far from its place in the lattice a middle goes round, coarse and fine, and how much the panes' weights differ. */
  round: Object.freeze([0.37, 0.25]),
  weight: 0.2,
  shut: 0.92,
  /** The window's sway in heights, and its turn: radians, and heights at the shape's rim at most. */
  sway: 0.03,
  lean: Object.freeze([0.35, 0.075]),
  /** The lead's half width: pixels, and a share of the reference pixel on top; and at most so many pixels and so much of the lattice's pitch. */
  lead: Object.freeze([0.35, 0.42]),
  slim: Object.freeze([0.25, 0.035]),
  /** How much of the picture behind it a pane shows, drawn as large as the pane, and how far off its own place at most, in panes. */
  shows: 0.7,
  tilt: 0.9,
  /** How much of a front's light goes through the glass, and how much through the lead (which has to stay dark, or the panes melt into one). */
  front: Object.freeze([0.8, 0.1]),
  /** The share of the panes one kick lights. */
  lit: Object.freeze([0.12, 0.09]),
});

/** The pitch of the lattice for a slot, in heights. */
export function pitchOf(st, h) {
  // (a strip is as wide as its seed says, and grows and shrinks as it goes)
  const { narrow: wide } = st.panes;
  const narrow = st.shapeName === 'strips' ? wide * PANE.strip * girthOf(st.sd) : wide;
  // (coarse or fine, a narrow shape takes as much from both)
  const own = Math.min(1 - PANE.seeds + 2 * PANE.seeds * frac(st.sd * 5.31), narrow / PANE.across / (PANE.pitch[0] * PANE.side[0]));
  return Math.max(lerp(PANE.pitch[0], PANE.pitch[1], st.panes.fine) * own, PANE.least / PANE.side[1] / h);
}

function put(U, i, st, { h }) {
  const r = st.panes;
  const v = (k) => U.v[i * SLOT + k].value;
  const pitch = pitchOf(st, h);
  const way = r.way + r.first;
  // the whole window sways and turns a little with its panes
  const lean = rv(st.sd, 90) * Math.PI + Math.min(PANE.lean[0], PANE.lean[1] / Math.min(r.far, 0.8)) * Math.sin(way * 0.37 + r.sd * 40);
  v(0).set(1 / pitch, Math.cos(lean), Math.sin(lean), r.open);
  v(1).set(way, r.last - r.first, lerp(PANE.round[0], PANE.round[1], r.open), frac(st.sd * 17));
  v(2).set(r.wave < 0 ? -9 : r.wave, 0, r.lift, frac(r.no * 0.618034 + st.sd * 61));
  v(3).set(r.at[0], r.at[1], 0, 0);
  v(4).set(r.runs, 0, lerp(PANE.lit[0], PANE.lit[1], r.open), 0.5 * pitch * h);
  const lead = Math.min(PANE.lead[0] + PANE.lead[1] * Math.max(0.7, h / 800), PANE.slim[0] + PANE.slim[1] * pitch * h);
  const sway = PANE.sway / pitch;
  v(5).set(lead, 0.07 + 0.2 * st.pulse * r.level, sway * Math.sin(way * 0.61 + 1), sway * Math.cos(way * 0.47));
  // the front runs in one of the scene's colours and leaves another
  const first = frac(r.points * 0.381966 + st.sd * 7.31);
  v(6).copy(U.all[pick(first)].value).w = pitch;
  v(7).copy(U.all[pick(frac(first + 0.42))].value);
}

export function writePanes(U, state, slots, frame) {
  if (state.name === 'voronoi') put(U, 0, state, frame);
  for (let i = 0; i < slots.length; i++) if (slots[i].name === 'voronoi') put(U, i + 1, slots[i], frame);
}

/** The vec4s of the slot `slot` (a plain number, none for slot 1, or a loop's index: then each is one variable, filled by the slot's number). */
function slotOf({ S, U, slot }, count) {
  if (slot === null || typeof slot === 'number') return Array.from({ length: count }, (_, k) => U.v[(slot ?? 0) * SLOT + k]);
  const own = Array.from({ length: count }, () => S.vec4(0, 0, 0, 0).toVar());
  const fill = (i) => () => own.forEach((v, k) => { v.assign(U.v[i * SLOT + k]); });
  S.If(slot.equal(0), fill(0)).ElseIf(slot.equal(1), fill(1)).Else(fill(2));
  return own;
}

export function panesStyle({
  S, U, slot, d, suv, asp, toUV, read, folded, lc,
}) {
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, cos, If, Loop, length, dot, inverseSqrt,
  } = S;
  const [lay, way, play, from, how, look, ringA, ringB] = slotOf({ S, U, slot }, 8);
  // the pixel in the lattice, turned by the window's own angle and swayed
  const p = vec2(dot(lay.yz, d), dot(lay.yz, vec2(d.y, d.x.negate()))).mul(lay.x).add(look.zw).toVar();
  const cell = floor(p).toVar();
  const f = p.sub(cell).toVar();
  const chance = (q) => fract(q.mul(vec3(1, 7.7, 53.1)));
  // the places of the middles it may belong to. Its square's four corners while the centres are shut; the ends of the nearest side and the two centres on
  // both sides of it while they are open; and as they open the three nearest corners, the centre and what lies on beyond
  const places = S.array('vec2', 5).toVar();
  const place = (i, at) => places.element(i).assign(at);
  const n = step(0.5, f).toVar();
  const flip = float(1).sub(n);
  const middle = vec2(0.5, 0.5);
  place(0, n);
  place(1, vec2(flip.x, n.y));
  place(2, vec2(n.x, flip.y));
  place(3, flip);
  If(lay.w.greaterThan(0), () => {
    const off = abs(f.sub(0.5));
    const flat = step(off.y, off.x).toVar();
    const beyond = middle.add(n.mul(2).sub(1).mul(vec2(flat, float(1).sub(flat))));
    place(4, mix(flip, beyond, step(0.6, lay.w)));
    place(3, middle);
    If(lay.w.greaterThan(0.999), () => {
      place(1, mix(vec2(flip.x, n.y), vec2(n.x, flip.y), flat));
      place(2, middle);
      place(3, beyond);
    });
  });
  // the pane this pixel lies in: its middle and its number; and the middle of the one next to it
  const mine = vec2(0, 0).toVar();
  const other = vec2(0, 0).toVar();
  const number = float(0).toVar();
  const best = float(9).toVar();
  const second = float(9).toVar();
  const opening = lay.w.greaterThan(0).and(lay.w.lessThan(1));
  Loop({ start: 0, end: 5, name: 'pane' }, ({ pane }) => {
    If(pane.lessThan(4).or(opening), () => {
      const spot = places.element(pane).toVar();
      // (the place itself is exact on a card: from whichever square it is reached, a pane gets the same number)
      const a = fract(cell.add(spot).mul(vec2(0.1031, 0.1173)).add(way.w)).toVar();
      const q = a.x.add(a.y.mul(7.13)).mul(a.y.add(a.x.mul(5.71)).add(33.3)).toVar();
      const h = chance(q).toVar();
      const far = h.z.sub(0.5).mul(-PANE.weight).toVar();
      // (a centre has a half in its place, and opens in its turn)
      If(opening, () => { far.addAssign(step(0.25, fract(spot.x)).mul(clamp(h.z.mul(0.6).add(1).sub(lay.w.mul(1.6)), 0, 1)).mul(PANE.shut)); });
      // (no two go round at the same pace)
      const turn = h.y.mul(6.2831853).add(way.x.add(way.y.mul(h.z)).mul(h.x.mul(1.3).add(0.4)));
      spot.addAssign(cos(turn.sub(vec2(0, 1.5707963))).mul(way.z));
      a.assign(f.sub(spot));
      far.addAssign(dot(a, a));
      If(far.lessThan(best), () => {
        second.assign(best);
        other.assign(mine);
        best.assign(far);
        mine.assign(spot);
        number.assign(q);
      }).ElseIf(far.lessThan(second), () => {
        second.assign(far);
        other.assign(spot);
      });
    });
  });
  const who = chance(number).toVar();
  // how far the lead's side is, in pixels
  other.subAssign(mine);
  const edge = second.sub(best).mul(inverseSqrt(dot(other, other))).mul(how.w).sub(look.x).toVar();
  // the way from the pixel to the pane's middle, back in heights
  const home = mine.sub(f).toVar();
  const near = dot(home, home);
  home.assign(vec2(lay.y.mul(home.x).sub(lay.z.mul(home.y)), lay.y.mul(home.y).add(lay.z.mul(home.x))));
  const uneven = dot(home, who.yx.sub(0.5)).mul(0.5).add(1);
  const heart = d.add(home.mul(ringA.w)).toVar();
  const lies = toUV(heart.x, heart.y).toVar();
  const slip = who.yz.sub(0.5).mul(ringA.w.mul(PANE.tilt)).div(vec2(asp, 1));
  const body = read(folded(lies).add(suv.sub(lies).mul(PANE.shows)).add(slip)).toVar();
  // its glass: one of the scene's colours, from nearly clear to deep, uneven across the pane
  const own = fract(who.x.mul(113.7)).toVar();
  const hue = mix(mix(U.all[3].rgb, U.all[2].rgb, step(own, 0.78)), U.all[1].rgb, step(own, 0.4)).toVar();
  hue.mulAssign(hue);
  const deep = fract(who.z.mul(31.7)).mul(0.62).add(0.12).toVar();
  const lead = body.mul(0.16).toVar();
  const glow = hue.mul(deep.mul(0.06)).toVar();
  body.mulAssign(mix(vec3(1, 1, 1), hue, deep).mul(deep.mul(0.7).add(uneven)));
  // the light along the lead
  const by = clamp(float(1).sub(edge.mul(0.3)), 0, 1);
  glow.addAssign(hue.mul(0.65).add(0.35).mul(by.mul(by).mul(look.y)));
  // a snare's front: each pane it reaches lights up whole (with none its age is below any way's length)
  const since = play.x.sub(length(heart.sub(from.xy)).mul(how.x)).toVar();
  since.assign(clamp(since.mul(26), 0, 1).mul(clamp(float(1).sub(since.mul(1 / PANES.glowS)), 0, 1)));
  glow.addAssign(hue.mul(since.mul(PANE.front[0])));
  lead.addAssign(mix(ringB.rgb, ringA.rgb, since).mul(since.mul(PANE.front[1])));
  // a kick's panes: the sun stands behind them
  If(play.z.greaterThan(0), () => {
    const sun = play.z.mul(step(fract(who.x.mul(71.3).add(play.w)), how.z)).toVar();
    glow.addAssign(hue.mul(sun).mul(float(1).sub(near.mul(0.9)).max(0.35)));
    lead.addAssign(hue.mul(sun).mul(0.3));
  });
  lc.assign(mix(lead, body.add(glow.mul(float(1).sub(body))), clamp(edge.add(0.5), 0, 1)));
}
