/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What is on the picture now, in plain words, for the frame counter's line (`?vg-debug=fps`): the scene, the light that plays in it, the
// weather or the guest, the big show or the moment, the lens. It reads what the layers say of themselves and changes nothing.
//
//   NAMES                 the words: `scene`, `light`, `air`, `sky`, `ring`, `moment`, `lens`, each by the name the code has
//   seenOf(ctx, vj)       the list for the layers' context `ctx` and the VJ's view `vj` (`{ moment, warp }`), either null for none

import { SPONGE_TUBE } from './worlds/tunnel-sponge.js';

/** Under this much of it a thing is not seen. */
const LEAST = 0.05;

export const NAMES = Object.freeze({
  scene: Object.freeze({
    ground: 'river valley', sky: 'sky', space: 'space', underwater: 'deep sea', tunnel: 'tunnel', grid: 'grid', mirror: 'mirror world', data: 'data',
    waves: 'frozen waves', pipes: 'stone organ', grooves: 'giant record', garden: 'giant garden', clouds: 'sea of clouds', whirl: 'whirlpool',
    stairs: 'falls of stairs', arches: 'stone arches', sea2: 'sea from inside', instrument: 'great lute', cave: 'cave of light', machine: 'clock tower',
    library: 'endless library',
  }),
  light: Object.freeze({ bars: 'light bars', frames: 'light frames', panels: 'light panels' }),
  air: Object.freeze({
    storm: 'storm', snow: 'snow', ash: 'ash', neonrain: 'neon rain', noir: 'black and white', blacklight: 'black light', sandstorm: 'sandstorm',
    lanterns: 'lanterns', birds: 'birds',
  }),
  sky: Object.freeze({ aur: 'aurora', neb: 'nebula', sun2: 'second sun', ecl: 'eclipse', blood: 'red moon' }),
  /** What rings the middle, by its body. */
  ring: Object.freeze({ rock: 'stones', crystal: 'stones', metal: 'stones', mirror: 'mirror ball', glass: 'glass ball', gyro: 'gyroscope' }),
  moment: Object.freeze({
    bullet: 'bullet time', stutter: 'stutter', rewind: 'rewind', planet: 'little planet', shatter: 'shatter', screens: 'screens', inverse: 'negative',
    blackout: 'blackout', wire: 'wireframe', drift: 'drift', rise: 'camera rise', streaks: 'streaks', portal: 'portal', fold: 'folding view',
    flash: 'flash', dip: 'dip', windows: 'windows', zoom: 'endless zoom', ink: 'ink',
  }),
  /** The lenses whose own name says too little; the others go by it. */
  lens: Object.freeze({ ikeda: 'barcode', type: 'letters', crt: 'tube screen', sort: 'sorted pixels', slit: 'slit scan', ascii: 'characters', voronoi: 'cells', datamosh: 'smeared video', colorsplit: 'colour split' }),
});

export function seenOf(ctx, vj) {
  if (!ctx) return [];
  const { world, stands, atmo, guests } = ctx;
  const lenses = [ctx.lensState, ...(ctx.lensSlots ?? [])].filter((lens) => lens?.on && lens.amt > LEAST);
  const out = [
    ctx.terrain?.tube === SPONGE_TUBE ? 'carved tunnel' : NAMES.scene[world?.place ?? world?.kind],
    stands?.plays && NAMES.light[stands.idea],
    atmo?.k > LEAST && NAMES.air[atmo.name],
    guests?.level > LEAST && NAMES.air[guests.name],
    ...(ctx.sky?.shows ?? []).map((name) => NAMES.sky[name]),
    ctx.city === true && 'city',
    NAMES.ring[ctx.arc?.ring],
    ctx.wheel > LEAST && 'wheel of drops',
    ctx.liquid?.age >= 0 && 'liquid blobs',
    ctx.melt?.lifting && !ctx.coverLand?.up && 'melting land',
    ctx.fold?.on && 'folding land',
    ctx.coverLand?.staged && 'cover as a land',
    ctx.coverLights?.up && 'cover in lights',
    NAMES.moment[vj?.moment],
    NAMES.moment[vj?.warp],
    ...lenses.map(({ name }) => `lens ${NAMES.lens[name] ?? name}`),
  ];
  return [...new Set(out.filter(Boolean))];
}
