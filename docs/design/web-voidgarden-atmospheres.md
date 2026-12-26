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
  sandstorm); no weight is ever 0, so every name stays reachable. The two rain kinds (storm, neon rain) keep
  `RAIN_WEIGHT` (0.6) of their weight, so rain shows in about one world in seven (0.15: the node case counts it per world
  shown, over 500 seeded tracks in `worldOf`'s mix, the worlds that never rain counted dry; it was 0.20 at weight 1); `rainAmount(k, loud)` is how much of its rain falls: a light fall at `RAIN_MIN` (0.12) when the music is
  quiet, rising with loudness to `RAIN_MAX` (0.6), scaled by the roll-in `k` so it fades in and out. The amount sets how many
  drops fall; a drop is at its full brightness from `RAIN_MAX` on (`rainMesh`'s `fullAt`), below that a quieter fall has fewer and dimmer drops.
- The normal sky moods (`MOODS` in `layers/sky-kinds.js`: dusk, golden hour, dawn, overcast, neon haze, double sun) keep
  their full sun, horizon light and ambient: only the white atmospheres (snow, sandstorm, ash) are graded down, and
  `voidgarden_grade.py` holds the brightest still to 8 times the night moods' median.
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
(about 1 100 on WebGPU, 720 on WebGL2); the sky is written overcast, dim and grey (clouds up, sun and stars down,
thicker grey fog, `u.dim` at 0.34); a bolt is a fork of strips from the cloud to the ground plus, with `wfx`, a white
flash over the screen (brighter low). Each streak is a box-filtered line at least 1.5
pixels wide at its distance (a thinner one is drawn that wide and dimmer, so its light across is the unwidened one's),
with its head rising over the first 4 % and its tail falling over the last 12 %, and it is lengthened by its speed on the
screen: up to 1.4 times from 0.5 to 4 screen heights a second, so a near drop is the longer streak (`tsl/atmo/edge.js`).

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
is left, crushes the shadows and adds grain. The lights are spread up to white (`noirTone`), so what is bright keeps its
shading, and of each colour only the part that points the accent's way stays (`noirTint`): it fades as the hue turns
away, with no edge on a surface of several colours.

## Snow, ash and sandstorm (`layers/atmo/snow.js`, `ash.js`, `sandstorm.js`, `drift.js`, `tsl/atmo/fall.js`)

The three weather kinds share one way of working. Each particle kind is one instanced draw of camera-facing quads
(`tsl/atmo/fall.js`): an instance has a fixed place in a lattice that wraps round the camera, hashed from its index and
the visit's seed, so the field streams past as the camera flies and costs the same anywhere; it moves with `u.time`,
which follows the Motion level (Still holds it in the air, Calm slows it), and fades toward the box's walls and near
the camera. Nothing is drawn under 1.5 pixels across at its distance: a flake or ember is drawn that wide and dimmer by
its area, a dust streak is a bell across at least 1.5 pixels wide at half its peak with the light it had. The light is graded each frame, after the sky wrote it (`drift.js`): a colour is taken toward a tint at
the brightness it has now times a boost, but at least a floor, so even a night palette is lifted to the look (a snowy
night is pale, not dark); the albedo tint is scaled up where the land should read paler. The fog's tint is written at unit
brightness (the sky takes the fog's colour at the sky's own brightness) and follows the roll-in. A made-ahead build
hands back every geometry, material and render object (`release`), as storm's does.

- **Snow.** Slow round flakes, swaying as they fall (about 3 200 on WebGPU, 2 000 on WebGL2), through thick fog:
  the sky is a pale overcast haze (floors of about 0.11 to 0.15 on its colours), the sun kept as a pale disc with a wide
  glow, the fog about three times thicker, and the albedo scaled up about 1.8 times. The sky, fog and land tints are
  near neutral and the lights and the albedo a touch warm (they multiply with the palette's blue, and a cold tint on
  each reads blue), so the land reads white (blue over red about 1.05 in the browser check, bound 1.15). None
  of it waits for the world effects.
- **Ash.** Snow's grey: dark, torn flecks that turn as they fall (about 1 800 / 1 200) in a brown-grey haze, the land
  greyed, the sun dull; and embers drifting up through the fall, a second instanced draw (about 300 / 160) that
  flickers and is added on the picture. With `wfx` each ember has a wide soft glow; without it a small hard dot, so the
  effects shed still leaves the embers. Ash has two looks, picked from the track's seed
  (`pickAshLook`, half and half, so the same track always gets the same ash): LIGHT, a light milky grey with the hills
  near white (the sky's floors about 0.2 to 0.34, the albedo scaled up 4 times), and DIM, a dusk grey a step under snow
  (the sky's floors about 0.8 of snow's, so its picture stays a step under snow's; floors about 0.05 to 0.12, the
  albedo 1.8 times) with the embers standing out. LIGHT is brighter than snow. They differ only in the numbers of
  `ASH.looks`. The word `ash:light` or `ash:dim` keeps one look; `ctx.atmo.look` says which is on (the check reads it).
- **Sandstorm.** Dust streaks blown sideways (about 1 800 / 1 100; the wind's sign and slant from the seed), each
  stretched along the wind as it lies on the screen; the whole picture a warm dusty orange (a night lifted to it), the
  land dry sand, the fog thick and orange (its density times nine: a short sight). The dust and the grading do not
  wait for the effects. With `wfx` a post hook of its own (`shimmerHook` in `tsl/atmo/fall.js`, set by `sandstorm.js`
  as noir's is) adds a heat shimmer: one full-screen pass with one read of the picture, resampled at a sine of `u.time`
  pushed sideways (at most about 0.34 % of the width, one sine of about 0.1 of the height at 6 rad/s) in the band from
  0.45 to 0.9 of the picture's height (y down; the push fades in over a tenth of the height at each edge), scaled by the
  roll-in and faded by a full-frame hit (`1 - full`). The hook reads the picture's texture, which the composed hook
  hands it (`composeHook`) only when the world has no post hook of its own; with `tex` null it
  returns the colour. The pass exists only while the hook is set, so a phone (`wfx` off) and a sandstorm that rolls in
  mid-visit have the body only; it is compiled with the atmosphere's prepare, like noir's.
## Neon rain night (`layers/atmo/neonrain.js`, `tsl/atmo/neonrain.js`)

A night of rain with coloured light in it: the sky is written dark and violet (the lights and the fog leaned to the
night's colours, the stars up, the sun down, `u.dim` at 0.16), neon rain falls through the view (one instanced draw of
about 980 streaks on WebGPU, 650 on WebGL2, each pink, cyan or pale violet), and neon lamps stand about the camera
on a lattice (one instanced draw of 56 or 36: a glowing head with its light smeared down below it). The seed sets the
shares of the three colours and where the lamps stand; they stand on the ground the land shows under the camera. With
`wfx` a post hook of its own is the wet ground's gloss: a cool dark grade, and the picture's bright saturated lights
smeared down the screen (the brightest of 9 taps above each pixel, `screenUV` y down, each decaying 0.955 a pixel on a
640-pixel picture, weighted 0.2 above the horizon and 0.55 below it), with a faint gloss low on the screen. With a world
hook on, `tex` is null: the grade and the gloss only. The smear and the gloss pulse on the beat events and not
otherwise: none in silence, none at Motion Still, half in Calm. A phone with the effects shed has the night, the rain
and the lamps.

## Blacklight (`layers/atmo/blacklight.js`, `tsl/atmo/blacklight.js`)

A dark room where each thing glows in a colour of the scene's own palette, with bright edges, river and centre piece. It
brings no colour of its own.

**A visit's colours** (`inksOf(hexes, key)`): four roles, drawn by the visit's seed from the palette's hues (the lead, its
neighbour, the accent, the far side of the wheel).

- `main` and `second` take the wide areas. They stand at least 90 degrees apart, and never both on the violet side of the
  wheel, where two colours mix into one violet.
- `accent`, a third hue, takes the small and the brightest lights.
- `dark` is the room under both wide colours. It is neither brown nor violet, and stands away from both.
- A gold goes brown where it is dim, so on a wide area it leans into the reds or the greens.
- The roles ease to a new track's palette at its own rate and turn with the palette cue.

**The body** writes the sky's and the land's lights to those colours each frame (`GLOW`). By visit one big thing has a lit
face, the sky or the land (`FACES`). It drives the palette's two colours, which the river, the walls and the sparks read, to
`main` and `second`. It puts a halo (one camera-facing quad, a core and a ring) on the centre piece wherever the `ctx.hero`
record puts it, whatever kind shows (the layer reads `at` and its size, and edits no centre file).

**The post hook** (with `wfx`) takes the picture down into the dark and keeps the coloured lit parts glowing.

- What is grey takes the colour of its place, `main` near and `second` far.
- One light can lie over the sky and the land alike, so up in the picture what wears `main` takes `second`, and lower
  down the other way round.
- In space, the tunnel and the sea one surface with a colour of its own fills the picture, so two lamps light it from two
  sides, `main` and `second`, dark where they meet.
- Each edge is drawn in the colour of the thing it outlines: a 3x3 Sobel of the square root of the picture's luminance
  read from `tex`, and a wider ring for the glow; with a world hook on, the derivatives `dFdx`, `dFdy` of the colour shown.
  The picture under an edge goes dark, so the two colours do not mix to grey.
- A bright near thing that changes its colour, the river's lines above all, keeps its brightness in the new one.
- What gets brighter than the screen can show is scaled down to it, not cut off channel by channel, so a beat widens the glow
  and does not bleach it.

Colours, halo and edges pulse on the beat events only (none in silence or at Motion Still).

## Checks

`scripts/web-checks/node/voidgarden-atmosphere.mjs`: the table, the picks (pure, fits, no repeat, every name reachable, about 2 in 3),
the layer over fake kinds (built when picked, a still's pure pick, forced words, made ahead and released, the hook
composed once, roll-in over a bar and never in a still), storm's bolt rule and fork, noir's grey, the sandstorm's shimmer hook (set only with `wfx`, composed through `composeHook`, the colour unchanged with no `tex`), the runtime's
atmosphere hooks, and the share of the time over simulated hours of the real conductor; for snow, ash and sandstorm
the grading, one instanced draw per particle kind, the counts by tier, and, over a real atmosphere record, that the
prepare is made, a still never adopts it, the take does, and a dropped one frees only its own objects.
`voidgarden-atmosphere-night.mjs` (neon rain and blacklight on the real layer: made ahead and adopted, a dropped prepare
freeing only its own objects, a still never adopting, the beat pulse, the halo from the hero record, a blacklight visit's
colours over 32 covers) and `voidgarden_atmosphere_night.py` (both engines, both tiers: each differs from rest by its
numbers, the blacklight never one hue all over and other hues with another palette, its edges and its river glowing where the
picture at rest does not, more so on a beat, the sheen low on the screen, the pulse, a still, the effects shed, the phone, made ahead per kind).
`scripts/web-checks/voidgarden_atmosphere.py` (both engines, both tiers): each of storm and noir differs from rest on the ground and
the grid, each of snow, ash and sandstorm differs from rest on the ground and a second world (snow white, ash grey with embers, sandstorm orange with a short sight, as absolute numbers over a night palette), noir's saturation, still determinism, lightning against Motion, the effects shed, made ahead, the pass
existing only while shown; for the sandstorm's shimmer, the hook's band (it changes the lower band with `u.time` and nothing above or below it, y down), nothing with `wfx` off, a displacement that grows with the strength, and a take made ahead that builds none of the atmosphere's nodes nor the land's and the river's nor any other layer's, the flora included (each build
counted by the part of the scene it is for, so a red names the part), the chain's builds and pipelines held to prepared <= bare floor < cold. Perf numbers are in [web-voidgarden-checks.md](web-voidgarden-checks.md).

## The air (depth haze and light shafts)

The haze is part of the post composite, not a coat over the finished frame. `tsl/post.js` reads the scene through
`air.apply` (`tsl/shafts.js`), once, where the scene is read: in linear light, before the bloom and the tone, with one tap of the
scene pass's depth at the same coordinates. What is far is veiled toward a colour of the palette's roles, `1 - exp(-z * density)` capped per
kind (`KINDS` in `layers/shafts.js`: density, cap, the sky's horizon band), and the light of the shafts is added with one more tap. So the covers,
the white flash, the blackout, the dip to black, the vignette, the folds of the mirror world and the lens kaleidoscope, the edge pass
(FXAA and SMAA), the grain and the dither all come after the air: a black or white frame is black or white whatever the world, a fold
folds the haze with the picture, and the haze's steps are smoothed with the rest. `layers/shafts.js` only writes the numbers each frame
(a layer with no scene object); a lens's interior re-reads the scene and is unhazed but consistent.

The haze eases off on bright pixels (`LIGHT` in `tsl/shafts.js`: whole under a linear luminance of 0.1, gone at 0.5), so a light (a beam, laser, star or glyph, drawn additively with no depth write) is not veiled by the far field behind it.

Colours, computed per frame into uniforms (nothing per pixel): the haze is the palette's dark base (`u.colBase`, the 60 %) with 4 to 9 % of the
lit pair (grey 45 %, the accent a 15 % touch of it) mixed in; the shafts are the lit pair (`u.colA`, `u.colB` at .35, the accent a 12 % touch,
grey 30 %) lifted 30 % toward white. Both colours take the scene's `fade`: the composite adds them after the materials took it. Each visit varies the haze (`pickAir`: density x0.75 to 1.3, the lit share 4 to 9 %) and the shafts; a budget
swap inside a visit never restarts the haze's rise (`IN_S`, 1.4 s; a still is whole). Space has no haze veil (its nebula is its air; the shafts
only: a flat veil lifted the blacks). The land worlds (ground, mirror) keep their own fog: their haze is multiplied by `exp(-z * fogD)` (the fog's
own density, read each frame) and has no sky band, so it adds only what the fog has not given and makes no step at the horizon.
The underwater world's haze is a deep tone, not a veil of light (`tone` 0.05: the share of the palette's haze colour kept; the shafts' `beam` is half): water absorbs, so what lies far down gets darker, never greyer, and the abyss stays far darker than the sand. A held frame (a moment's shards, tiles and fold) is shown through the composite's own tone, roll-off, S-curve and grade (`display` in `tsl/post.js`), so it looks like the picture it was taken from; it holds no haze (the air reads the live depth), so over the fold's flap the haze is the one thing missing.

The shafts are a pass of their own: `createShaftsMaterial` draws soft streaks of an angular noise fanning from the light, thinning with the
distance from it, into the half-size target `air.target` (a pixel while none shows), which the post chain calls after the scene's pass and the
composite reads with four taps a texel apart. They come on a seeded 6 visits in 10 (pure in seed and kind). The light is the sun's screen place in the
worlds with a sky, the tunnel's far end, and over the top edge elsewhere. The streaks fade to nothing where the depth tap says
geometry is near (under 8 % of the pick's reach, whole at 40 %): no shaft through a wall. What stands before the light stops them
(the next section). The drift follows the frame's Motion level (Calm half,
Still and reduced motion none, a still keeps the seeded phase). The pass exists only while shown: made at the first frame the scene's depth exists,
compiled in the background as its own draw (`air.compile`, the chain's compile line: the pipeline the draw uses, its vertex program and its target's depth, so a take and a `wfx` regain make none), kept from one visit to the next while wanted,
made ahead for the next visit (the layer wraps `ctx.atmo.prepare`, which the world runtime calls with the next kind and seed), freed when neither visit wants it.
The budget's `wfx` given up sheds the pass (never made ahead) and keeps the haze.

**What stops the shafts.** One rule (`lightOpen` and `pathOpen` in `tsl/shafts.js`, written once: the shader runs it on nodes, the
harness on numbers) asks two things of the scene's depth. *Does the light itself show?* 32 reads over a disc of 0.06 screen heights about
it, in the vertex stage (three vertices a frame, so they cost nothing), the rim counting least: a ridge that rises over the sun takes
the light evenly, a trunk or a bird before it takes a little. The same reads give the distance of what covers it. *What does the way
on the screen from the pixel to the light cross?* 8 reads (`RAY.taps`), their start shifted by a fixed pattern of the pixel's own, whose
grain the composite smooths with four reads of the target a texel apart. A pixel's light is the larger of two parts:

- **in front of what the pixel shows**, as far as the light itself shows, and no further than the nearest thing on the way lets it: a
  surface `z` away at the share `f` of the way shades the air past `z (1 - f)`. For a light overhead (the top edge) the way stays as far off as the pixel, so only what stands nearer than it does. Level ground under an open sun never does, so an open
  picture keeps the fan it had; a slope beside the sun does.
- **behind what covers the light**: a pixel that shows the sky, or land well past that cover (1.4 to 2 times its distance), has the
  share of the way that is open to the light (for the sun the sky alone: it stands behind a further ridge too, so a range past a nearer hill has
  its light only where sky lies between). So a sun behind a mountain gives none in front of it and none on the ground below, and the
  shafts begin at the ridge and pass its gaps.

Only the sky lies behind the sun. The other lights (the top edge, the tunnel's far end, the sun behind the camera) stand in the world: what is past
the shafts' own near range (8 to 40 % of the reach) covers none of them. What lies off the screen counts as open.

**The sun's halo in the fog** stops at the land too. The sun's disc is behind the land by its depth, and the bloom and the anamorphic streak come
only from what is bright in the picture, but the fog's colour carried the sun's halo onto the face of a mountain that hid it. `landCover`
(`layers/sky.js`) reads 27 heights of the ground toward the sun once a frame, on the CPU, at places fixed to the ground 12 units apart (read at
places that move with the camera, narrow ridges slip between them and the light flickers); `env.sunShow` (1 the whole sun, 0 none) and
`env.sunWall` (how far away the land that hides it stands) follow within a third of a second. The fog's halo falls to `sunShow` on everything
nearer than 1.4 times that distance and is whole from twice it, so the far land still runs into the sky. Trees and towers do not count here.

Screen-space limits: the haze takes the depth of the opaque geometry behind a pixel, so an additive piece (2.4's grid wire and data glyphs, rain,
particles, stars, lasers) over a dark pixel is veiled by what is behind it (near rain over far ground is dimmed; bright light is eased out of the veil); what stops the shafts is what
the picture shows (a tower just off the screen, or one hidden behind another, stops none). Words: `shafts:on` / `shafts:off` keep the shafts shown or away, `haze:off` keeps the haze away, for the A/B of
their look and cost. `voidgarden-air.mjs` holds the pick and its bounds, the rows of the kinds, the fog left out, the air in the composite, the pass made
only while shown and its compile, the palette's roles, the drift against the Motion level, the haze's level kept across a swap and the next visit's
pass made ahead; `voidgarden_atmosphere.py` `the_air_is_in_the_picture` draws it: with both on, a black hit and a full black cover read as their colour, the
blackout lights no more than without the air, a white flash stays white, and the mirror's forms match across their line.

## The fog of war (the `blackout` moment)

For a bar the picture is a dim, blurred copy of the scene, drained of most colour and washed in the palette, and the music opens windows in
it (`layers/fogwar.js`, pure; `tsl/fogwar.js`, the shader). The blur is two quarter-size passes of their own (a 9-tap gaussian along x that
also takes the scene down to that size, one along y; their `autoUpdate` follows the fog, so nothing draws at rest; the chain's own blur `b2`
is the bloom's thresholded bright pass and cannot serve); the composite samples the result once (15 of 16 sampled textures, the uniform
buffers unchanged: the look is one vec4 uniform and the blur's size lives in the passes' own materials). The dark is 0.35 to 0.45 of the
scene's light, 0.72 drained, then washed by the palette's second colour (0.55 to 1). Each appearance of the moment varies its look from
its seed (`lookOf`: the dim, the wash, the halo's hue between the accent and the palette's light, the blur's size 0.8 to 1.4, a kick
spot's life 3 to 4 beats), and the dim and the halo's hue breathe while it shows. The spots roll on the beat events of `frame.events`
only: a `kick` opens a spot that blooms in 0.22 s and lives 3 to 4 beats (0.8 to 2.6 s), so five or more overlap on a loud loop; a `hat`
a sparkle (0.12 of the height, a bright glint at its middle) for 0.3 s (not at Calm); the bass (`frame.u.bass`) widens the open kick spots
by up to 0.55; a `section` event for a drop lifts the fog for a bar of the tempo (not in the moment's first beat). 14 slots (a full set
gives a new kick the oldest kick's slot and drops a hat); places come from the moment's seed (`placeOf`, `hatPlaceOf`, y down). Silence, a
pause or a mute start none and the open ones fade; Still and reduced motion see the plain scene (the conductor starts no moment there);
Calm gets the kicks only, at 0.7 of the radius. A spot has a soft edge and a faint halo. The fragment stage has no uniform buffer to
spare, so the spots are rasterised on the CPU into one 160x90 RGBA texture (`rasterize`: red the opening, green the halo, blue the
glint) that the hit stage's colour step samples. The beacons' own light shows only as the blurred copy shows it. `PULLED` in
`vj/conductor.js` takes a moment out of the pick: name `'blackout'` there to pull the fog.
