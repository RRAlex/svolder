/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What drawn lands share of their light: the haze of a form that fills the picture, and a colour that stands out from the sky.

const LUMA = [0.2126, 0.7152, 0.0722];
/** What a pixel's colour goes through last (./kit.js `finish`), for a form whose pixels are many and whose corners stand close: the haze is worked out at the corners, whole.
 * Far off the land takes the middle distance's colour at its own brightness (../layers/sky.js `stepped`), so a strong colour needs that apart from what is let through.
 * `name` begins the names of what is handed from the corners to the pixels. `at(place)` belongs into the corners' function when they are worked out in one go, `of(place)` is for a
 * place that is a node; `over(col, at)` gives the pixels' colour, `at` their place. */
export function hazeOf(kit, name) {
  const { S, sh } = kit;
  /** What it adds, and what it makes of a colour: `[vec3, vec4(tint for its brightness, share of itself)]`. */
  const parts = (place) => {
    const V = place.sub(S.cameraPosition).toVar();
    const dist = S.length(V).toVar();
    const mist = sh.mistI(V, dist).toVar();
    const seen = (r, g, b) => sh.fog(S.vec3(r, g, b), V, dist, place.y, mist);
    const adds = seen(0, 0, 0).toVar();
    const white = seen(1, 1, 1).sub(adds).toVar();
    const itself = white.y.sub(seen(1, 0, 0).y.sub(adds.y).div(LUMA[0])).toVar();
    return [adds, S.vec4(white.sub(itself), itself)];
  };
  let [own, through] = [['vec3', 'Veil'], ['vec4', 'Through']].map(([type, word]) => S.varyingProperty(type, name + word));
  const self = {
    at: (place) => { const [adds, makes] = parts(place); own.assign(adds); through.assign(makes); },
    of: (place) => {
      [own, through] = [0, 1].map((i) => S.varying(S.Fn(() => parts(place)[i])(), name + ['Veil', 'Through'][i]));
      return self;
    },
    /** `clear`: how much of the haze the colour stands before, 0 to 1. */
    over: (col, at, clear = null) => {
      const { lib, u } = kit;
      const c = S.vec3(col).toVar();
      const far = c.mul(through.w).add(through.xyz.mul(S.dot(c, S.vec3(...LUMA)))).add(own);
      const seen = clear ? S.mix(far, c, clear) : far;
      return S.vec4(lib.frost(seen, u.frost).mul(u.fade).mul(lib.dimLand(u)), 1);
    },
  };
  return self;
}

/** The colour of the set that is least like the sky, all of them as bright as one another: a light from the side in it parts a dark form from what is
 * behind it. */
export function otherOf(kit, name) {
  const { S, sh } = kit;
  const { dot, normalize, select, vec3, vec4 } = S;
  return S.varying(S.Fn(() => {
    const sky = normalize(sh.env.horC.add(sh.env.zenC).add(0.001)).toVar();
    const best = vec4(0, 0, 0, 9).toVar();
    for (const c of [kit.u.colAccent, kit.u.colA, kit.u.colB]) {
      const like = dot(normalize(c.add(0.001)), sky).toVar();
      best.assign(select(like.lessThan(best.w), vec4(c.div(dot(c, vec3(0.34)).add(0.06)), like), best));
    }
    return best.xyz;
  })(), `${name}Other`);
}
