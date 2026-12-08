<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the atmospheres

An atmosphere changes the whole setting of the world on show: the sky and fog, the light, a veil of weather in the
air, and for one of them the colour of the picture. It is a layer over whichever world shows, picked from the world's
seed, so a still can show one. About two visits in three carry one; the plain ground with none is on screen at most
about an eighth of the time. The theme's page is [web-voidgarden.md](web-voidgarden.md), the worlds are in
[web-voidgarden-worlds.md](web-voidgarden-worlds.md), the checks in [web-voidgarden-checks.md](web-voidgarden-checks.md).

## The table and the picks (`layers/atmosphere-kinds.js`, pure)

- `ATMOS` names the atmospheres in order: `storm`, `snow`, `ash`, `neonrain`, `noir`, `blacklight`, `sandstorm`.
  Only the kinds with a module in `layers/atmosphere.js` `KINDS` show (each kind is a module in `layers/atmo/<name>.js`
  and one row of that table).
- `FITS` is the worlds each takes: storm on the ground, grid, mirror and data; snow and ash on the ground, sky and
  mirror; neon rain on the ground, grid, data and mirror; sandstorm on the ground, grid and sky; noir and blacklight
  on every world, and the only two the underwater, tunnel and space worlds take.
- `pickAtmo(seed, visit, world, energy, prev, avail)` is the atmosphere of a visit or null: the visit carries one with
  chance `CARRY` (0.8 on the ground, 0.65 elsewhere: the ground is the look to show least plain), then one of the
  world's fits by weight, never `prev` (the one the visit before carried), among `avail` (the kinds with a module).
  The music leans the weights through three bands of `energy` (calm weights snow, loud weights storm and
  sandstorm); no weight is ever 0, so every name stays reachable.
- `rollIn(seed, section)` says whether the section change numbered `section` rolls an atmosphere into the visit
  (chance 0.3); `rollPick` names which, among the world's fits.
- The ground's share of the time is not here: `GROUND_SHARE` (0.5, worlds/index.js: the chance a world after a set's
  first is the ground) and `TUNING.groundLean` (1.08, vj/surprise.js: how much the conductor leans to the ground
  against the best abstract world) bring it to about a quarter of the time over a song.

## The layer (`layers/atmosphere.js`)

The layer comes after the cover lens and before the post layer in the draw order and builds a kind's module only when it
is picked. Per visit it keeps `current` (the module on show), the picks it made for each seed and world, and the
visit's number.

- **Live picks.** A build for a world visit takes the pick kept for its seed and world; a new one counts one more
  visit and picks with `prev` the atmosphere before. Coming back to a seed and world shows the same atmosphere,
  unless that is the one the visit just before showed (then it is picked again: never two in a row). A roll-in counts as the
  visit's atmosphere, so the next visit does not repeat it either.
- **Stills.** A build that names no kind (the scene's `frameFor`, a frame for a seed) takes the pure pick of the seed
  and the world (visit 0, no `prev`, a fixed energy) and touches nothing the live scene keeps, so the same seed draws
  the same atmosphere whatever the live scene did.
- **Roll-in.** At a section change in a live frame, a visit with none may roll one in: `rollIn` says whether and
  `rollPick` which (never the atmosphere already made ahead for the next visit, so that visit still takes it ready);
  the module is built with `k` at 0 and rises to 1 over a bar. It is not rolled at Motion Still, in a
  still, or under a forced word, and a rolled noir has no post hook (a hook changed mid-visit would compile at once).
- **Forced.** `?vg-debug=atmo:<name>` shows that atmosphere over every world and seed (a name with no module shows none),
  `atmo:none` none. The layer's `force(word)` is the same for the checks.
- **Extras.** `ctx.atmo.wfx` is the budget's `wfx` at the visit's start (a page's first visit takes it from the budget the layers were made with), kept for the visit (as a world's): a module's
  heavy parts (storm's flash, noir's post pass) run only with it, its body never depends on it, so a phone with the
  effects shed reaches every atmosphere.

### The module

`{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras, warm?(ctx, on) }`, made by a factory once for
each build. `build` makes objects into `ctx.atmo.root` and writes no uniform of the scene; `update` runs after the sky
has written its light (so it may write over `ctx.env`, `ctx.u.dim`) and only on the world on show; `k` is the roll-in, 0
to 1. A module sets `ctx.atmo.post` to a post hook `(colour, full, tex) => node`: the world's own hook is drawn first,
then this one on its colour. `tex` is the picture before the world's hook, handed over only when the world has no hook
of its own (so a hook that reads the picture about a pixel reads what is shown); with a world hook (the mirror, the
underwater wobble) it is null and the hook works from the colour. `ctx.atmo.hook(name, make)` makes such a hook once for
the layer: the pair (world hook, atmosphere hook) is composed once (`ctx.atmo.compose`), so a pipeline warmed for the
pair is the one the build takes. A particle effect is one instanced draw; a heavy draw sits in its own object that
exists only while it shows.

### Made ahead

`worlds/index.js` `prepare(kind, seed, frame)` builds the next world beside the one on show and compiles it; it builds
the next visit's atmosphere there too (`ctx.atmo.prepare`): a module of its own (never the live one's instance), on a
scratch record, its objects in the scratch scene, its post hook composed with the world's for the chain's warm. The
pick it makes is kept, and the real build of that visit (same kind of atmosphere, seed, world and effects) adopts the
module made ahead: its objects move into the live group and nothing is built again, so the first draw only swaps (a
prepare that does not match is freed by the world runtime's release). The storm's cloud deck sits on the main camera's
layer while it is made ahead, so the compile sees it. A dropped prepare disposes its
module at once, but the module hands back what it made (geometries, materials, render objects, tables: `release()`
returns them) and the world runtime frees them with the world's, once the compile that reads them has settled (a take
keeps them a few updates, so the live build's first draw finds the programs), and a build of the live atmosphere is never touched by it. At the build, the world runtime composes the
live atmosphere's hook after the world's before the chain takes the world's hook.

## Storm (`layers/atmo/storm.js`, `tsl/atmosphere.js`)

Low dark clouds, rain streaks and lightning on loud hits. The cloud deck is one dome in the backdrop (a ceiling seen
in perspective, thickest overhead); the rain is one instanced draw of streaks that fall through a box round the camera
(about 1 700 on WebGPU, 1 100 on WebGL2); the sky is written overcast, dim and grey (clouds up, sun and stars down,
thicker grey fog, `u.dim` at 0.34); a bolt is a fork of strips from the cloud to the ground plus, with `wfx`, a white
flash over the screen (brighter low) and a kick of the sky's exposure.

A bolt falls on a `peak` the director marked as a flash, or a kick of 0.75 or more, while the music is loud (0.3), a
second or more after the last bolt and with the roll-in past half; none at Motion Still or in reduced motion (the
frame's level is 0), half as bright in Calm. A still carries no events, so it shows the clouds and the rain.
The hits are read from the director's events (`peak`, `kick`) and the frame's `u.loud`, not from the scope feed: still
pure, since a still carries no events and never shows a bolt.

## Noir (`layers/atmo/noir.js`)

Black and white that keeps only the palette's accent colour, hard shadows and grain. The body takes the colour out of
the sky's and the land's light each frame (the lights are written grey, the palette's second colour grey, the accent
`u.colA` left alone) so a phone with the effects shed still reads black and white. With `wfx`, a post hook of its own
(one more pass in the chain's world-hook seam, existing only while noir shows) takes the colour out of everything that
is left, keeps the pixels near the accent's hue, crushes the shadows and adds grain.

## Snow, ash and sandstorm (`layers/atmo/snow.js`, `ash.js`, `sandstorm.js`, `drift.js`, `tsl/atmo/fall.js`)

The three weather kinds share one way of working. Each particle kind is one instanced draw of camera-facing quads
(`tsl/atmo/fall.js`): an instance has a fixed place in a lattice that wraps round the camera, hashed from its index and
the visit's seed, so the field streams past as the camera flies and costs the same anywhere; it moves with `u.time`,
which follows the Motion level (Still holds it in the air, Calm slows it), and fades toward the box's walls and near
the camera. The light is graded each frame, after the sky wrote it (`drift.js`): a colour is taken toward a tint at
the brightness it has now times a boost, but at least a floor, so even a night palette is lifted to the look (a snowy
night is pale, not dark); the albedo tint is scaled up where the land should read paler. The fog's tint is written at unit
brightness (the sky takes the fog's colour at the sky's own brightness) and follows the roll-in. A made-ahead build
hands back every geometry, material and render object (`release`), as storm's does.

- **Snow.** Slow round flakes, swaying as they fall (about 3 200 on WebGPU, 2 000 on WebGL2), through thick cold fog:
  the sky is a pale overcast haze (floors of about 0.4 to 0.55 on its colours), the sun kept as a pale disc with a wide
  glow, the fog about three times thicker, and the albedo scaled up about seven times with near-neutral land tints (the
  cold is in the sky and the fog only: tints multiply, and a cold one on each reads blue), so the land reads white. None
  of it waits for the world effects.
- **Ash.** Snow's grey: dark, torn flecks that turn as they fall (about 1 800 / 1 200) in a brown-grey haze (floors
  about 0.6 of snow's), the land greyed, the sun dull; and embers drifting up through the fall, a second instanced draw
  (about 300 / 160) that flickers and is added on the picture. With `wfx` each ember has a wide soft glow; without it a
  small hard dot, so the effects shed still leaves the embers.
- **Sandstorm.** Dust streaks blown sideways (about 1 800 / 1 100; the wind's sign and slant from the seed), each
  stretched along the wind as it lies on the screen; the whole picture a warm dusty orange (a night lifted to it), the
  land dry sand, the fog thick and orange (its density times nine: a short sight). The dust and the grading do not
  wait for the effects. With `wfx` a post hook of its own (`shimmerHook` in `tsl/atmo/fall.js`, set by `sandstorm.js`
  as noir's is) adds a heat shimmer: one full-screen pass with one read of the picture, resampled at a sine of `u.time`
  pushed sideways (at most about 0.17 % of the width, one sine of about 0.1 of the height at 6 rad/s) in the band from
  0.45 to 0.9 of the picture's height (y down; the push fades in over a tenth of the height at each edge), scaled by the
  roll-in and faded by a full-frame hit (`1 - full`). The hook reads the picture's texture, which the composed hook
  hands it (`composeHook`) only when the world has no post hook of its own; with `tex` null it
  returns the colour. The pass exists only while the hook is set, so a phone (`wfx` off) and a sandstorm that rolls in
  mid-visit have the body only; it is compiled with the atmosphere's prepare, like noir's.
## Neon rain night (`layers/atmo/neonrain.js`, `tsl/atmo/neonrain.js`)

A night of rain with coloured light in it: the sky is written dark and violet (the lights and the fog leaned to the
night's colours, the stars up, the sun down, `u.dim` at 0.16), neon rain falls through the view (one instanced draw of
about 1 500 streaks on WebGPU, 1 000 on WebGL2, each pink, cyan or pale violet), and neon lamps stand about the camera
on a lattice (one instanced draw of 56 or 36: a glowing head with its light smeared down below it). The seed sets the
shares of the three colours and where the lamps stand; they stand on the ground the land shows under the camera. With
`wfx` a post hook of its own is the wet ground's gloss: a cool dark grade, and the picture's bright saturated lights
smeared down the screen (the brightest of 9 taps above each pixel, `screenUV` y down, each decaying 0.955 a pixel on a
640-pixel picture, weighted 0.2 above the horizon and 0.55 below it), with a faint gloss low on the screen. With a world
hook on, `tex` is null: the grade and the gloss only. The smear and the gloss pulse on the beat events and not
otherwise: none in silence, none at Motion Still, half in Calm. A phone with the effects shed has the night, the rain
and the lamps.

## Blacklight (`layers/atmo/blacklight.js`, `tsl/atmo/blacklight.js`)

Deep violet with fluorescent edges, river and centre piece. The body writes the light violet each frame, pushes the
palette's two colours (what the river and the sparks read) toward cyan and magenta, and puts a halo (one camera-facing
quad, a core and a ring) on the centre piece wherever the `ctx.hero` record puts it, whatever kind shows (the layer
reads `at` and its size, and edits no centre file). With `wfx` a post hook takes the picture to violet, draws its edges in
fluorescent light (a 3x3 Sobel of the square root of the picture's luminance read from `tex`, and a wider ring for the
glow; with a world hook on, the derivatives `dFdx`, `dFdy` of the colour shown) and keeps the saturated bright parts
glowing. Colours, halo and edges pulse on the beat events only (none in silence or at Motion Still).

## Checks

`scripts/web-checks/node/voidgarden-atmosphere.mjs`: the table, the picks (pure, fits, no repeat, every name reachable, about 2 in 3),
the layer over fake kinds (built when picked, a still's pure pick, forced words, made ahead and released, the hook
composed once, roll-in over a bar and never in a still), storm's bolt rule and fork, noir's grey, the sandstorm's shimmer hook (set only with `wfx`, composed through `composeHook`, the colour unchanged with no `tex`), the runtime's
atmosphere hooks, and the share of the time over simulated hours of the real conductor; for snow, ash and sandstorm
the grading, one instanced draw per particle kind, the counts by tier, and, over a real atmosphere record, that the
prepare is made, a still never adopts it, the take does, and a dropped one frees only its own objects.
`voidgarden-atmosphere-night.mjs` (neon rain and blacklight on the real layer: made ahead and adopted, a dropped prepare
freeing only its own objects, a still never adopting, the beat pulse, the halo from the hero record) and
`voidgarden_atmosphere_night.py` (both engines, both tiers: each differs from rest by its numbers, the sheen low on the
screen, the pulse, a still, the effects shed, the phone, made ahead per kind).
`scripts/web-checks/voidgarden_atmosphere.py` (both engines, both tiers): each of storm and noir differs from rest on the ground and
the grid, each of snow, ash and sandstorm differs from rest on the ground and a second world (snow white, ash grey with embers, sandstorm orange with a short sight, as absolute numbers over a night palette), noir's saturation, still determinism, lightning against Motion, the effects shed, made ahead, the pass
existing only while shown; for the sandstorm's shimmer, the hook's band (it changes the lower band with `u.time` and nothing above or below it, y down), nothing with `wfx` off, a displacement that grows with the strength, and a take made ahead that builds none of the atmosphere's nodes nor the land's and the river's nor any other layer's, the flora included (each build
counted by the part of the scene it is for, so a red names the part), the chain's builds and pipelines held to prepared <= bare floor < cold. Perf numbers are in [web-voidgarden-checks.md](web-voidgarden-checks.md).
