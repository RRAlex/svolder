<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the fill of each world

What each world's fill registers on the shared kit: surfaces, pieces, life and the checks that read them. The kit itself, the
schedule and the placer are in [web-voidgarden-fill.md](web-voidgarden-fill.md); the worlds are in
[web-voidgarden-worlds.md](web-voidgarden-worlds.md).

## tunnel

The tunnel wears eleven surfaces, stands five set pieces along the flight and runs five lives (`worlds/fill/tunnel.js`; the
surfaces' shaders and the vertex wobble are in `tsl/tunnel.js`, the wiring in `worlds/tunnel.js`). The visit starts on the
schedule's first run and the kit changes the surface along the flight; `tunnel:<surface>` forces one, `piece:<name>` places one
kind, `fill:off` returns the four plain styles (picked from the seed and the palette).

- **Surfaces** (`SURFACE_ORDER`): `rings`, `hex`, `veins`, `data` (the four plain styles, the same functions the style hooks use: the kit's blend
  of one surface is the plain picture to the pixel), `carved` (courses of blocks in bond, chiselled edges, runes inlaid in some that
  glow with the beat), `vents` (8 by 6 metal panels, bevels and rivets, every other panel a vent whose slats show a glow behind),
  `geode` (voronoi facets, each a colour from the palette and the third, bright edges, glints), `led` (an LED wall showing the spectrum: a column a 1.3 units
  along the tube is one band, bars rise from the floor up both walls, a peak dot; the 64 spectrum bins plus the bass, mid and
  high), `ice` (frost, cracks holding a faint glow, glints), `glass` (the sky above the horizon and the land below it seen from
  inside through struts that ring the tube every 12 units), `liquid` (caustics; the walls also wobble with the bass in the vertex
  function, only with `wfx` and Motion on). Each is `(ctx, uvw) -> colour` over the wall's own coordinates and is evaluated only
  where it shows.
- **Pieces**, one instanced draw each, merged geometry with a per-vertex tag (frame, lamp, blade, hub): `chamber` (a colonnade of
  six pillars with lamp rings and lintels), `branch` (a side tunnel's mouth on each wall), `catwalk` (a deck across at 16 units over the
  camera, rails, hangers, lamps), `fan` (a ring with six blades that turn in the vertex stage, off the line, above the camera; `wfx`),
  `gate` (an elliptical ring of lamps round the tube; `wfx`). The ones on the line keep 9 units clear of the flight line, under the
  camera's lowest height.
- **Life**: `racers` (24 streaks in their lanes round the wall, positions from the music's clock `phase`: it runs with the level and
  the loudness, so Still holds them, and a mute or a pause stops it), `vents` (steam from seeded nozzles in the walls, two puffs each on the same clock; a snare
  swells it and throws six sparks from the nozzle nearest 70 units ahead; none while paused or muted), `gates` (an `extras` life, built when the effects come on; a beat sends a front down
  the flight at 460 units a second from the camera, each gate it passes flares and fades over a second; the front is a uniform of
  the gates' material, keeps running after the window and parks, and a beat is taken once the last run is past the window), `fans` (an `extras` life too; the
  blades' angle is a uniform of the fan's material that the life advances with the level and the bass, so Still holds the fan), `streaks` (24 soft tapered additive comets of the accent
  colour: each beat event launches three, which `worlds/tunnel-shape.js` runs at the camera at the flight's speed times one plus the loudness; the life only draws them, and a pause, a mute or Still ends them). Pools are sized at build; a step allocates nothing. The tube's centre and its section form
  are on the terrain seam (`seam.axis`, `seam.shape`) for the lives: `onWall` puts a racer, a puff or a streak on the wall of the
  section as it is (the ellipse scaled at the angle), inset 1 to 1.2 units. The `around` set pieces follow the section: their vertex stage scales each local point about the axis by the
  reach at its angle (`reachOf`, the wall's own function; the `section` life writes the form weights), so a gate's lamps sit within
  3.2 units inside every form's edge and never past it by more than 0.6. The wall's own shader (`tsl/tunnel.js`) adds the kick rings to
  every surface and leans the lamps' colour to the accent with the highs. The `openings` life draws the windows (the glass surface's
  view, `outsideOf`) and the side bore (a ray cast against a cylinder, so it has depth) as patches of their own: three instanced meshes
  of one, each with its own material, written on the wall by `seam.wallAt` and empty (`count` 0) while shut, so the wall pays nothing
  for them; see `web-voidgarden-flight.md`.
- **Proofs**: `node/voidgarden-fill-tunnel.mjs` (the registered names and words, every surface and piece built with the real three.js
  and TSL, the lives' pools and clock, the real record: made ahead, a take builds nothing, a dropped prepare frees only its own,
  a jump into and out of the tunnel; the life on the wall of every section form; the streaks on beat events; the fork on its plan's cells; the openings' patches on the wall and empty while shut) and `voidgarden_fill_tunnel.py` (neutrality of the four styles with `tubeform:round,tubefork:off`, the highs move the wall colour, every surface and piece differs
  from the visit and from each other, the lives show, the schedule swaps, the jump, the first draw cold against prepared).

## underwater

The sea has six surfaces, three set pieces and two kinds of life (`worlds/fill/underwater.js`; the shaders are in
`tsl/underwater-fill.js`, the wiring in `worlds/underwater.js`). The moods (teal, violet, amber, midnight, kelp, red) are
the water's colours and stay a pick of the visit (`underwater:<mood>`); the surfaces change along the flight on top of
them, and `underwater:<surface>` forces one.

- **Surfaces.** `sand` (ripples and grain), `rock` (plates with dark cracks and a little moss), `coral` (patches of the
  palette's two colours over dark sand), `ice`, `abyss` and `waterline`. Each is a function of the land's shaded colour and
  the pixel's place, drawn in the world's own colour hook: the land hook of the pair on show is `waterColour` over the pair's
  blend, one function for each pair made once by `ctx.fill.hookFor`, and the land shader has no branch for any of them.
  Three of them also change the water as a whole, so they are camera-level amounts the world eases toward the run on show
  (`ctx.fill.surface`; a world made ahead reads none: the stage is `ctx.live`): `ice` (a slab over the camera in the surface
  plane's own material, the light of the water coming through its cracks), `abyss` (the deep colour, the surface's light and
  the background go nearly black, the camera's own light and the glow of the life are what shows) and `waterline` (the haze
  pass cuts the view at a wavy line with the air over it: a sky of the palette's two colours and a low sun; with `wfx` shed
  there is no haze pass and the surface is only the sunlit shallows of its seabed).
- **Pieces** (`floor` anchored, so each stands on the seabed; the world's `flight` gives the seabed as `floorAt`, which the
  journeys' camera clearance never reads over the land's own). The placer's `arc` is one range, so an arch and a vent stand
  at the right of the flight line and a pillar at its left. `arch`: a half-ellipse of lofted stone on two legs (reef grows
  on what faces up), `pillar`: a column with a broken top, `vent`: a chimney whose cup glows with the bass. Each radius is
  the geometry's own horizontal reach (a node case reads it back from the real geometry); the window is 260 ahead, 48
  behind: the water is the deep colour from 260 units, so nothing further out is placed.
- **Life.** `shoal`: six clouds of forty glints in one instanced draw (`GLINTS` 240, never over 256), camera-facing quads placed
  in the vertex shader from a seeded plan (`shoalPlan`: each cloud 6 to 14 units off the flight line, a soft ellipsoid of points,
  never a body). The clouds turn and swell with the bass and the kick at the Motion level (Still holds them); a hat event flashes
  the glints whose gate it passes and the flash falls in about a third of a second. Nothing flashes while silent, paused or muted,
  and not with `wfx` shed (`shoal:on` forces it, `shoal:off` draws none). A glint fades out within 1.5 to 4 units of the eye (`EYE`). `manta`: three flat shadows draped on the seabed, written
  as instance matrices each step (`floorAt`), gliding at the Motion level along the flight and wrapping unseen (560 units, past the fog).
- **Costs.** One instanced draw per piece kind, one for the glints and one for the shadows. Every pool is sized at build; the
  steps allocate nothing (a node case scans the bodies). A pair's blend holds two surfaces, never six.

## grid

`worlds/fill/grid.js` (the fill), `tsl/grid.js` (the lattices and the pieces' material), the grid module's own hooks.

The lattice does not cover the whole ground: the grid module weighs it by the ground mix (`layers/ground-mix.js`, `gridOf(seed).mix`), a slow noise mask that
drifts with the scene's seconds, opens with the bass and leaves the land's own surface in the gaps; the share is mostly lattice or mostly ground by visit.

- **Surfaces** (`grid:<name>`; the four plain style words force them): `square`, `diamond`, `triangle`, `nodes` (the four plain styles),
  `hex` (honeycomb), `polar` (rings and spokes round the centre piece: `ctx.hero.pos` while a piece shows, else a point
  ahead of the camera) and `scanline` (rows cut into segments, each column of segments half a line off). A visit starts on
  its first run. Each surface returns the ink of one ground pixel; the grid's colour hook adds the ground, the frost and the
  fade, and blends the two surfaces of the pair on show (`blendSurfaces`). A world with no fill (`fill:off`, or a node check's
  fake context) wires the seed's one style of the four plain ones.
- **Pieces** (`piece:<name>`), all `place: 'around'` and standing on the ground, drawn as additive lines in the scheme's
  colours (one pass of a transparent material that never writes depth, so the land hides what is buried, fading out toward
  the far end; a pattern is in the piece's own frame, `positionGeometry`, not the instanced position): `canyon` (two zigzag walls, 36 to 46 units off the line), `room` (four vertical planes across the flight, each
  with a doorway at least 24 units from the line, the lintel above the camera), `pyramids` (a pair flanking the flight),
  `arch` (a half ring of light, its legs going a little under the ground, inner radius at least 14.9) and `mountains` (a wire range each side, far off). The
  flight line moves up to about 17 units across a piece's length, so every opening keeps `CLEAR` plus that.
  The horizon's sun, planet and mountains are the world's own backdrop (`horizon:<name>`), not pieces.
- **Life** `nodes`: one pooled instanced draw of glowing octahedra standing on the ground along the flight (seeded per
  cell); a beat makes them swell and raises `ink.glow`, which brightens every piece's lines (the downbeat the more; Calm
  halves it; Still, mute and pause hold it at 0). The ring a beat already sends along the ground lines is the world's own.
- **`gridInk(ctx)`** is the one record of the lines' colours (`near`, `far`, `sun`) and the glow, one to a mount: the world
  writes the colours as the palette moves, the pieces and the nodes read them, so a prepared build and the live one share it.
- **Checks:** `node/voidgarden-fill-grid.mjs` (the schedule over seven surfaces, the pieces' geometry and the corridor, the
  placer, the life, and the prepare, take, drop and jump cases on the real `worlds/index.js` with resources counted per
  owner) and `voidgarden_fill_grid.py` (every surface and piece differs from rest and from its neighbours, one mesh per
  piece, a scheduled run swaps, a still is deterministic, a take with the fill made ahead builds exactly the world's own nodes, and one without builds the fill's too).

## space

Space fills its three layers from `worlds/fill/space.js` (geometry, pieces, lives) and `tsl/space.js` (the moods and the
materials); the world's own `worlds/space.js` mixes the moods in its dome.

- **Surfaces: four nebula moods.** `veil` (the nebula as the track's pair paints it), `ember` (hot filaments, red to pale
  yellow), `glacier` (wide cold clouds, a bright band) and `viridian` (green and teal ribbons). A mood is a colour of the
  dome's noise (`moodOf(ctx, name, nodes)`). The dome has no land to carry a blend by distance, so it holds the four
  moods in one graph behind four weights (one uniform): a mood is evaluated only where its weight is above zero, and a
  change of mood changes numbers, never the shader (nothing recompiles). The weights follow `ctx.fill.surface` (the pair
  and the blend of the schedule) eased over `MOOD_EASE` (1.2 s); a still (dt 0) holds. A world made ahead reads only the
  visit's first pair (`ctx.live`), never the live kit's run; `fill:off` keeps the veil alone; `space:<mood>` forces one.
- **Pieces** (one instanced draw each): `planet` (a banded giant lit from one side with a rim at the limb, 22 to 46 units,
  well off the flight), `belt` (56 faceted rocks in a ring round the flight line, none nearer than `BELT_INNER`, a
  piece to fly through), `station` (a ring with chasing window lights, a hub, spokes, a spine and panels, 10 to 18 units),
  `ringplane` (a broad ring 20 to 40 units below the flight to skim; a draw of the world's effects, `wfx`). Pieces fade
  to nothing toward the far plane. The shapes are triangle soups built by hand with a `part` attribute, the same every
  build; a piece is the same for every instance except its place, size and turn.
- **The camera's gap.** The belt and the ring plane are placed well ahead and the camera wanders in between, so in the vertex
  stage they part round the camera's position now (within 48 units along the flight, easing out to 120). A belt rock moves as
  a whole (one push from its centre for all its vertices, so its shape holds) until its near side is 13 units off the flight
  line across; a rock already clear barely moves. The ring plane lies at least 13 below the camera, vertex by vertex (the
  rare plane the camera has risen above is dragged down with it). The arithmetic is written once over an algebra
  (`rockPush`, `ringY` in `tsl/space.js`), run on numbers by the checks and on nodes by the materials; a node case reads the
  materials' vertex nodes on numbers against the numbers' run.
- **Life.** `comets`: one instanced draw of six; one drifts across the sky always (its phase is the seed's, so a still
  shows it), a drop's entry launches two more and a peak inside a drop one; each is placed relative to the camera and
  moves at the Motion level (Still: none launch, the ambient one holds). `hyperspace`: 160 lines in one draw, a box that
  wraps round the camera; a drop's entry (`k` = the Motion level) or a peak (0.6 of it) stretches the stars into lines
  along the flight, easing back over 2.6 s; an `extras` life: built only when `wfx` is on (a phone build made ahead has none, and it joins when the effects come on).
- **Words.** `space:veil|ember|glacier|viridian`, `piece:planet|belt|station|ringplane`.
- **Checks.** `node/voidgarden-fill-space.mjs` (the record, the schedule, the placer, the shapes, made ahead and taken,
  dropped, jumped into and out of, the weights, the lives, the step bodies) and `voidgarden_fill_space.py` (every mood and
  piece differs from the others and from rest, stills deterministic, the lives on a drop, made ahead against cold, a jump
  in and out).


## data

The data world's fill (`worlds/fill/data.js`, the graphs in `tsl/data.js`, the wiring in `worlds/data.js`): six surfaces, four
set pieces and three lives. The world wires the schedule in play (`ctx.world.fillWire`), its colour hook is the pair's
(`pairColour(a, b)` through `hookFor`) and lays the blended surface over the dark ground with the distance, height and music
shading the plain hook has. `data:<surface>` forces one (`data:rain`, `data:ledger`, `data:static` are the per-visit styles of the plain land).

| surface | what it draws |
|---|---|
| rain, ledger, static | the streams of code the world always had: lines run toward the camera, rows slide sideways, cells flicker |
| ascii | the land shaded in text: a character from a dot to a block for the land's own light and height, a slow shimmer |
| hexdump | rows of a memory dump scrolling toward the camera: an address, sixteen bytes (a third zero, dim), their letters; a byte lit in a few rows, a few bytes changing |
| circuits | traces at right angles over the ground, pads at the joints, chips, lights of their own speed running along the traces, louder with the bass |

Pieces (all extras: a phone keeps the surfaces; one instanced draw each, additive glass, faded out toward the far end):
`terminalroom` (a hall open at both ends, screens in frames on the walls and ceiling running text, more cells light on a beat,
placed on the flight line), `termwindow` (a floating terminal window with a title bar, scrolling text and a cursor block),
`textbridge` (a deck of running text over the flight on two pillars with a light climbing them), `servertower` (a far tower of racks,
small lights at each row's own rate, a beacon on top). Their patterns are functions of the piece's own coordinates and the rig's time
(the pool is packed, so nothing keys on the instance), so rooms differ by scale, turn and place.

Life (`life`): `packets` (an instanced mesh of streaks running toward the camera along lanes beside the flight, the music's
density sets how many, a snare event sends a surge), `cursors` (block cursors on the land, placed by the camera's depth, three
of them flash on each beat event; Still and a pause hold them half lit) and `burst` (writes the uniform the pieces' text lights with:
a beat event sets it, it falls away). The packets and the cursors draw only while the world's effects are on (a life flagged `extras`): a build made with them off
does not build them, and the kit builds and compiles them when they come on. They move at the Motion level.

Checks: `scripts/web-checks/node/voidgarden-fill-data.mjs` (registration and words, the schedule over the six surfaces, the placer's
clearance and the pieces' openings, the panel buffers, the real runtime and kit: a take adopts with no build, a dropped prepare frees only
its own build, a jump into and out of the world frees everything, the lives, the graphs built with no script error, purity) and
`scripts/web-checks/voidgarden_fill_data.py` (the surfaces and pieces differ in pixels, the lives, the scheduled run, a jump out, the
fill made ahead against a cold take).

## sky

The sky world's sea is one mesh and one material (`worlds/sky.js`, `tsl/sky.js`); its fill (`worlds/fill/sky.js`) registers
four surfaces, six pieces and the lightning. The pair on show is the kit's uniforms (`ctx.fill.uniforms()`), read by the
sea's shader, which holds the four surfaces in one program: a pair's change is a number, never a new program, and there is no
`fillWire` (the land is not used). Each surface is a function of the pixel's bag of nodes (the billow's normal, its height, the
light's colours, the canyon's share); the shader evaluates only the surfaces on show (up to three), blended per pixel over `BLEND` units. The
bag's noise and light terms are held in variables before the branches, so the program generates each once, not once per surface.

The kit hands the sea three surfaces: the run on show (`a`, to `edge`), the next (`b`, to `edge2`) and the one after (`c`). The shader
blends them by their shares at the pixel's z (`pairShares`) and evaluates each surface once, where its share is above 0. The sea
shows up to `SEE` (100) units past `edge2` and eases its end to a new one at 8 % of the way a frame, outward by at most `REVEAL`
(50) units a second (`reach`); beyond it the sea (and the canyon walls, which sink) fades into the rim colour. `SEE` is under the
shortest run (128), so what lies up to `edge2 + SEE` is the third surface alone and the change of pair turns nothing in sight; a
cut (the edge moved with the pair kept) moves `edge` and `edge2` by `CUT_SPEED` a second, so no pixel at a fixed z changes surface
in one frame. The fog bank of the two-surface sea hides everything past `edge2 + SEE`: at
least one run farther out, near the distance the fog takes over. The pieces that stand on the floor (`floorAt`) stand on the
canyon's lane (sunk) and its walls (raised by their mean height) where the surfaces on show hold a canyon at their z.

| word | what it shows |
|---|---|
| `sky:cloudsea` | the plain sea: white cloud, sunlit, the palette's tint in the shade (the same pixels as `fill:off`) |
| `sky:cloudcanyon` | the sea split into walls: the vertex stage lifts a wall each side of the land's own flight line (a lane of 24 units kept clear, a foot of 22, a top 26 above the sea) and sinks the lane's floor; the lane is in cool shade, the tops lit and warm |
| `sky:nightsea` | deep blue cloud lit by a moon, silver where it faces it; the tint gives way to the sky's own colour toward the rim |
| `sky:lowsun` | grazing light: long shade, gold on the billows facing the sun, lilac in their shade |

The surface names avoid the sky moods' words (`sky:night`, `sky:storm`): a mood keeps its meaning. A visit that has no fill
built (`fill:off`, or the world just built) shows the cloud sea, whatever the previous world's pair was.

Pieces (one instanced draw each, in the backdrop's layer so the sea's swells hide their feet; geometry authored facing +z):
`skyisle` (a flat-shaded rock island hanging above the sea, strata and a mossy cap), `cloudpillar` (a column of billowing
cloud, right of the flight) and `cloudanvil` (a tower with a flat top, left of it: an arc keeps a piece to one side, so the two
kinds fill both), `farstorm` (a dark mass far to the right, with a vein of lightning that shows only while it flashes),
`skyhalo` (two thin luminous rings and a haze, additive) and `sunrays` (crossed shafts of light standing on the cloud, additive);
the last two are effects (`wfx`). Every piece fades toward what lies behind it at the window's far end (from 250 to 370 units
off, the piece's own size taken in: the storm's 80): the sky dome's own base above the horizon, the sea's rim colour below it.
The two additive ones fade their alpha the same way (one draw each, no second pass), so a cell coming into the window is
already the colour of what it stands against. A piece the kit adds after the build (the
effects coming on) is put in the backdrop's layer by the lightning's `update` when the root's children change.

The lightning is the one life. Its flash (a uniform, one for the kit) is lit by a roll on each snare or peak event (3 in 10)
and, over a loud passage (the feed's `loud` above 0.1), by seeded pulses: slots of 4.3 s, a double flicker in some of them
(`pulseAt`, pure in the seed and the time, so a still shows the same flash). Nothing launches while silent, paused or muted;
Motion Still holds it dark, Calm halves it (the state keeps its decay; the light written is `flash * level`). It lights the storms and pillars from within and lifts the sea a little.
The balloons, flocks and kites are the objects layer's, which the sky never hides and prefers (`WORLD_PREFERS.sky`).

Checks: `scripts/web-checks/node/voidgarden-fill-sky.mjs` (the registration and the words, the geometry, the canyon's numbers,
the lightning, and the made-ahead hand-over on the real `worlds/index.js` record: the prepare is on the record, the take builds
nothing, a dropped prepare frees only its own build counted by owner, jumps into and out of the sky leak nothing, a long flight over many pairs makes no rewire, compile or material, the effects coming
on late land in the backdrop layer, no crossing or cut turns a surface in view at 10, 20 and 35 u/s, a floor piece stands on the canyon floor) and
`scripts/web-checks/voidgarden_fill_sky.py` (the pixel cases above, the schedule with no node build, the lightning, a jump through
four worlds, and the first draw made ahead against cold on fresh pages).

## mirror

The mirror has forms, not surfaces: `worlds/fill/mirror.js` registers the four forms of `tsl/mirror.js` `FORMS` as its surfaces
(`horizon`, `side`, `four`, `kaleido`, in that order) with no pieces and no life, and the kit's schedule runs them along the
flight like any world's: a visit starts on its first run's form, never holds one for 12 bars, and a change morphs over `BLEND`
units. `mirror:<form>` forces one (`?vg-debug=world:mirror,mirror:kaleido`); with `fill:off` the mirror is the plain one, the horizon.

- **The forms.** `horizon` is the picture about the horizon (the lower side as drawn, the upper its reflection, the line kept on the
  screen); `side` is about a vertical line through the middle (the right half as drawn); `four` is about both lines, three of the
  four quarters reflected; `kaleido` is six slices round the middle, each the mirror of its neighbour, reading a 60 degree wedge
  of the picture below the middle and turning slowly (`TURN_RATE` 0.12 radians a second at rest, a little more with the loudness).
  The camera's roll turns every form like the true horizon, so the flip journey turns the mirror line (or the slices) with the picture.
- **One hook, no compile.** The post hook holds all four folds in one graph and picks the pair on show by two uniforms (`formA`,
  `formB`) and morphs them by `blend`; the hook reads the texture once. A change of form changes uniforms only: nothing compiles
  in a flight (a browser case counts the node builds). The kaleido reads a wedge scaled to stay inside a portrait screen. The kaleido's `turn` is accumulated on the CPU from the clock, scaled by the
  Motion level (Calm half, Still and a muted or paused feed none), and starts from the seed's own angle and way round.
- **Rich.** The reflection's ripple, fade, tint and the glint along the fold lines (`rich`, from `wfx`) apply to every form's
  reflected parts, by their distance from the nearest fold; with `wfx` shed a reflected part is the exact mirror image, which the
  symmetry cases measure.
- **Made ahead.** The mirror's fill is on the kit's record like any other (its root empty: nothing to draw, so no mesh and no
  compile of its own); the post hook and its uniforms are made once per mount, so a prepared take builds fewer node graphs than a cold one (the case counts both). A world made ahead
  reads no run of the world on show: its form uniforms keep what its build wired (the module reads the kit's run only while its
  own fill is the live one).
- **Checks.** `node/voidgarden-fill-mirror.mjs` (the folds' symmetries and their JS twin, the wiring and the turn, the prepare, the take,
  the dropped prepare and the jump in and out against the real `worlds/index.js`) and `voidgarden_fill_mirror.py` (the forms differ
  pairwise, each is the symmetry it is named for on the screen, a flight changes form with no graph built, the turn follows the
  Motion level, stills are deterministic, a jump in and out, the mirror made ahead against a cold take).
