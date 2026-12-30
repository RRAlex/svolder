<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the fill of each world

What each world's fill registers on the shared kit: surfaces, pieces, life and the checks that read them. The kit itself, the
schedule and the placer are in [web-voidgarden-fill.md](web-voidgarden-fill.md); the worlds are in
[web-voidgarden-worlds.md](web-voidgarden-worlds.md).

## tunnel

The tunnel wears twelve surfaces, stands five set pieces along the flight and runs six lives (`worlds/fill/tunnel.js`; the
surfaces' shaders are in `tsl/tunnel-walls.js`, the wall they are on and the vertex wobble in `tsl/tunnel.js`, the wiring in `worlds/tunnel.js`). The visit starts on the
schedule's first run and the kit changes the surface along the flight; `tunnel:<surface>` forces one, `piece:<name>` places one
kind, `fill:off` returns the four plain styles (picked from the seed and the palette).

- **The row** (`worlds/tunnel-row.js` keeps the hits, `tsl/tunnel-row.js` lights a cell by them): everything in the tunnel is a cell of one row, with a place along the
  flight, one round the wall and one up its own height, each 0 to 1. The places along the flight are 16 cells of 10 units, then the same again; they
  belong to the wall, so a cell keeps its step while the camera flies on. A kick lights the camera's cell on the hit and runs away from it, a cell
  every eighth of a beat; in a build it comes in from the far end and winds round the wall. A snare lights the floor and climbs both sides to the roof
  in half a beat, every other cell a quarter of a beat later; from one section to the next it climbs down instead. With no kicks to be heard the beats
  send soft ones. With a cable to the world its hits take the place of both: each is a kick and every second one climbs the walls as well, and when the cable has
  been silent for two beats the row plays the song's own kicks and snares until it speaks again. Still holds the row, a pause or a mute starts none. The wall, the pieces, the lamps
  and the jets all ask `rowOf(ctx).lit(along, round, up)` (`row.at` in plain numbers) for their own cell and nothing flashes for itself: what drives the row can be
  changed in this one place.
- **Surfaces** (`SURFACE_ORDER`), each cut into cells that ask the row for their light and lit by two lamps that fly along (`shine`): `rings` (hoops of
  neon every 5 units on lacquered staves, the kicks' and the snares' in turn), `hex` (six-sided tiles of dark glass with broken edges, sixteen rows round
  the tube, lit from inside), `veins` (wet cushions between veins, dark until a hit; a kick runs down the veins and shows red through the cushions), `data` (screens in steel
  frames, one a cell of the row long: running code, the spectrum, one large sign that changes on the beat, some off; a hit turns a screen over, dark letters on glass that is
  lit from behind), `carved` (courses of worn blocks of different lengths, light in the joints that a kick runs through, signs cut in some that a snare lights),
  `vents` (dark steel plates with bolts; behind the slats of every other one a lamp, on the rest a row of small lamps for the snares), `geode` (cut stones, each a flat top with six
  faces round it and in one of four colours, light inside them), `led` (an LED wall showing the spectrum: a column 1.25 units along the tube is one band, bars rise from the floor up both
  walls, a peak lamp; a kick passes as columns that burn, a snare climbs over the bars), `ice` (thick dark plates, frost, cracks that a kick runs through), `glass` (a town at night seen from
  inside through steel struts every 10 units with lamps in them: two rows of towers on either side, each tower a cell of the row, so a kick lights the windows of one after another down
  the street and a snare climbs their floors), `liquid` (two nets of light, one on the water and a wider one below it that answers a cell later; the walls also wobble with the
  bass in the vertex function, only with `wfx` and Motion on), `books` (bookshelves, below). Each is `(ctx, uvw) -> colour` over the wall's own
  coordinates and is evaluated only where it shows; it may take no derivatives and must name the level of every texture it reads, as two are blended in a branch.
  The wall's relief goes out towards the roof (`TUBE.meets`), so its two halves meet there, and a steel rail with a lamp in every cell covers the line where the
  patterns meet, one on the floor and one along the roof.
- **Pieces**, one instanced draw each (`worlds/fill/tunnel-bodies.js` lays them out, `tsl/tunnel-bodies.js` draws them). A piece is a list of
  segments, each a loft with broken edges that the vertex stage lays on the wall's own curve (`wallOf`): it bends with the tube and its
  section, rides the kicks' ripple, and draws back into the wall near a change of the surface and among bookshelves. `chamber`: two arches
  of blocks with a line of lamps; the spectrum lies round them, the bass at the floor, a block stands out as far as its band is loud, a kick goes
  from the one arch to the other and a snare climbs their lamps. `gate` (`wfx`): two rings of blocks that turn against each other by a step a beat.
  `fan` (`wfx`): a ring of blades round the tube that turns with the bass, each as long as its band is loud; a hit runs from their feet to their tips.
  `catwalk`: nine light tubes straight across the roof, one a half cell behind the other: every other one is a kick's, along the rest a snare closes from both walls to the
  middle. `branch`: a loudspeaker on either side wall: four rings that turn against each other a step a beat and are thrown out by the bass, a dome in
  the middle; a kick goes through them from the middle out. They stay low on the floor (`ROOM`) and out of the camera's room on the sides and under the roof.
  Pieces stand from 200 units ahead (the round at the end hides what is further off) to 32 behind. A section has sixteen corners (`CORNERS`), chosen so that a
  box, six sides and a round all come out right: each corner hands its whole make on, so many small triangles far off cost more than their pixels.
- **What the pieces are made of** goes with the surface they stand on (`SKINS`: the section's form, how much one differs from the next, how rough,
  mirroring and clear it is): tubes of gas for the rings, dark hexagonal plates with lit edges, bone with veins, black glass with code
  running in it, stone with runes, milled steel with slots, crystal, lamp panels, ice, glass with a glowing wire, water. They are lit by two
  lamps that fly along, the kicks' rings, the light at the tunnel's end and the lane on the floor. Nothing is transparent: a mirroring or a clear
  one looks the tunnel up along the reflected or the bent line of sight (`tunnelAlong`: ribs, rings, lane, end), so the rings slide over it.
- **The tunnel's end** (`worlds/fill/tunnel-end.js`, the life `end`; `tsl/tunnel-ends.js`): a solid round `END_AT` (160) units ahead shows what belongs to
  the wall there, so the sky never stands in the vanishing point: hoops thrown out by the beat (rings), a shutter of plates (hex), an eye
  (veins), a large letter made of small ones (data), a dial of runes (carved), a turbine (vents), a star of crystal (geode), a round screen of
  the spectrum (led), a low sun behind ice that a kick cracks (ice), a dark sun with the spectrum for its corona (glass), a whirlpool
  (liquid); the bookshelves have theirs, below, and on the way out the outside opens over it. When the surface there changes, the next end comes in from the middle on a beat. The far walls and
  pieces fade into its light (`wallOf().haze`), which takes the next of the scene's three colours on each beat. The shutter stands open and lit at
  rest too (`SHUTTER`: each value at rest and at its fullest). When the flight leaves the
  tube by the way it came in (the `approach` journey run back), the outside opens in the end and comes nearer before the worlds change places, in the two most colourful
  colours of the scene to come (an air that repaints that scene, made ahead, shows there too: grey with the one colour it keeps for the black and white, dark for black light); `ctx.wayOut` tells the way through (web-voidgarden-tunnel.md) where the round stands on the picture. The sponge has no
  round: it ends in its own fog, and breaks open from the middle.
- **Life**: `rails` (lamps on brackets along both walls, one a cell of the row, so the kicks run away along them; one row when it is quiet, two and three when it is
  loud, the third the snares': a stretch gets its own as it comes up behind the round at the end, and keeps it), `vents` (jets of cold smoke from both walls,
  `tsl/tunnel-jets.js`: a pair in every fourth cell; a snare sets off the nearest pair ahead with eight sparks, the next pair half a beat later and the one behind it
  another half; between the hits a wisp hangs at each nozzle; a pause holds the smoke in the air), `end` (above; it also
  hears for the pieces, `worlds/fill/tunnel-music.js`: the levels, the beats as a part that turns by notches, the light tubes'
  swing; all of it holds at Still), `streaks` (24 soft tapered additive comets of the accent
  colour: each beat event (with a cable to the world, each of its hits) launches three, which `worlds/tunnel-shape.js` runs at the camera at the flight's speed times one plus the loudness; the life only draws them, and a pause, a mute or Still ends them). Pools are sized at build; a step allocates nothing. The tube's centre and its section form
  are on the terrain seam (`seam.axis`, `seam.shape`) for the lives: `onWall` puts a jet, a spark or a streak on the wall of the
  section as it is (the ellipse scaled at the angle), inset 1 to 1.2 units. The wall's own shader (`tsl/tunnel.js`) adds the kick rings to
  every surface and leans the lamps' colour to the accent with the highs. The `openings` life draws the windows (the glass surface's
  view, `outsideOf`) and the side bore (a ray cast against a cylinder, so it has depth) as patches of their own: three instanced meshes
  of one, each with its own material, written on the wall by `seam.wallAt` and empty (`count` 0) while shut, so the wall pays nothing
  for them; see `web-voidgarden-flight.md`.
- **Bookshelves** (`worlds/fill/tunnel-books.js`, the life `shelves`): where the surface is `books` the wall stands `SHELVES.deep` (4.4)
  units further out and is only the dark back of the shelves; books, boards and posts are three instanced meshes placed by the wall's own
  numbers (`wallOf` in `tsl/tunnel.js`), so they follow its curves, bulges, section forms and blends and make room for the round openings.
  They stand in 18 rows. The spectrum lies along every shelf (the bass in the middle of 64 books, the next shelf half a length on) and
  pushes books out, quickly out and slowly back; a kick's ring pushes some out as it passes and runs a light along the boards of one shelf
  in three; on each beat another quarter of the glowing books lights, two quarters when it is loud. A book that moves never flashes and one
  that flashes never moves. They are drawn 290 units ahead; behind the last of them a round (`shelf-end`) shows the same rows and
  lamps running on into a light, which takes the next of the scene's three colours on each beat, and the far books fade into that light: the open
  end never shows the sky. With no shelf in sight nothing is drawn (`count` 0). `seam.cover(z)` is how far the shelves reach in from the wall,
  so streaks run before the books, and the rows of lamps draw back into the wall there as the pieces do.
- **What flies between shelves** (`proto/loose-plan.js` the rules, `proto/loose.js` the drawing; the library's tower uses both too): winged books
  (36 open books in four figures: two in three beat their wings once a beat, one a little after the other, the third glides and its leaves are
  lit, half of those on each beat; all are 1.45 times as large in a drop) or ribbons of ink (three, as broad as their
  part of the spectrum is loud, with writing that takes a step a beat and a word in four lit). A groove has the one that suits the song's
  character and the other after 16 bars; a build winds the ink tighter; a drop throws the books off the shelves, another figure on each of its first
  four beats, the one the song calls for (`proto/figures.js`), unless a light has the drop; a break has what was not there before. In the tower every third break has the loose pages instead. Neither
  covers the view: both shrink away close to the lens.
- **Proofs**: `node/voidgarden-shelves.mjs` and `node/voidgarden-loose.mjs` (the two above), `node/voidgarden-tunnel-row.mjs` (the row), `node/voidgarden-tunnel-ends.mjs` (the ends and the pieces' make), `node/voidgarden-fill-tunnel.mjs` (the registered names and words, every surface and piece built with the real three.js
  and TSL, the lives' pools and clock, the real record: made ahead, a take builds nothing, a dropped prepare frees only its own,
  a jump into and out of the tunnel; the life on the wall of every section form; the streaks on beat events; the fork on its plan's cells; the openings' patches on the wall and empty while shut) and `voidgarden_fill_tunnel.py` (neutrality of the four styles with `tubeform:round,tubefork:off`, the highs move the wall colour, every surface and piece differs
  from the visit and from each other, the lives show, the schedule swaps, the jump, the first draw cold against prepared).

## underwater

The sea has six surfaces, three set pieces and two kinds of life (`worlds/fill/underwater.js`; the shaders are in
`tsl/underwater-fill.js`, the wiring in `worlds/underwater.js`). The moods (layers, shafts, bloom, milk, ink, lagoon) are
how the water is lit and stay a pick of the visit (`underwater:<mood>`); the surfaces change along the flight on top of
them, and `underwater:<surface>` forces one.

- **Surfaces.** `sand` (ripples and grain), `rock` (plates with dark cracks and tufts of growth in a colour of their own), `coral` (patches of the
  palette's two colours over dark sand), `ice`, `abyss` and `waterline`. Each is a function of the land's shaded colour and
  the pixel's place, drawn in the world's own colour hook: the land hook of the pair on show is `waterColour` over the pair's
  blend, one function for each pair made once by `ctx.fill.hookFor`, and the land shader has no branch for any of them.
  Three of them also change the water as a whole, so they are camera-level amounts the world eases toward the run on show
  (`ctx.fill.surface`; a world made ahead reads none: the stage is `ctx.live`): `ice` (a slab over the camera in the surface
  plane's own material, the light of the water coming through its cracks), `abyss` (the deep colour, the surface's light and
  the background go nearly black, the camera's own light, the glow of the life and the seabed's own pools of two
  colours, which swell with the bass, are what shows) and `waterline` (the haze
  pass cuts the view at a wavy line with the air over it: a sky of the palette's two colours, banks of cloud and a low sun; the piece at the
  centre is never cut: where it reaches over the line the sea holds it whole in a drop, `pieceAt` and `waterlineOf`; with `wfx` shed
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
- **`gridInk(ctx)`** is the one record of the lines' colours (`near`, `mid`, `far`, `bold`, `sun`, the shares `fill` and `block`) and the glow, one to a mount: the world
  writes the colours every frame, the nodes read them, so a prepared build and the live one share it. A piece takes its own roles of the scene's set (`lib.tones('wire:<kind>:<seed>')`).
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
| `sky:cloudsea` | the plain sea: heaped cloud, sunlit, the scene's second colour in its shade (the same pixels as `fill:off`) |
| `sky:cloudcanyon` | the sea split into walls: the vertex stage lifts a wall each side of the land's own flight line (a lane of 24 units kept clear, a foot of 22, a top 26 above the sea) and sinks the lane's floor; the lane is in cool shade, the tops lit and warm |
| `sky:nightsea` | deep blue cloud lit by a moon, silver where it faces it; the tint gives way to the sky's own colour toward the rim |
| `sky:lowsun` | grazing light: long shade, gold on the billows facing the sun, lilac in their shade |

All four are one sheet of cloud (`tsl/cloud-sheet.js`) read at two sizes (`tsl/sky.js` `billows`): a heap stands up and hides what lies behind it the flatter the view
is, has a side to the sun and a side away from it, and shades the heap behind it. What the sun does not reach takes the scene's second colour (`shadeOf`), nearly dark
at the bottom of a crease. The bass lifts the heaps.

The surface names avoid the sky moods' words (`sky:night`, `sky:storm`): a mood keeps its meaning. A visit that has no fill
built (`fill:off`, or the world just built) shows the cloud sea, whatever the previous world's pair was.

Pieces (one instanced draw each, in the backdrop's layer so the sea's swells hide their feet; geometry authored facing +z):
`skyisle` (a flat-shaded rock island hanging above the sea, strata and a mossy cap), `cloudpillar` (a column of billowing
cloud, right of the flight) and `cloudanvil` (a tower with a flat top, left of it: an arc keeps a piece to one side, so the two
kinds fill both; each cloud body is a card that turns to the eye and bulges toward it, its bulges run together and torn at the edge
by the sheet of cloud, `massLook`), `farstorm` (a dark mass far to the right, with a vein of lightning that shows only while it flashes),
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

## City at night

An ingredient of three worlds, never one of its own: towers on the river's banks on the ground (mirrored in the water), the same towers in the mirror world (its fold hangs them from the sky too) and towers standing up through the sky world's cloud sea.

- **Parts**: `layers/city-plan.js` (pure: the share, the places, the music's state), `layers/city.js` (the layer) and `tsl/city.js` (the forms and the shading). It is a layer of its own, not a post pass.
- **Share and variation**: a seed draws whether a visit has a city (`CITY_SHARE`: ground and mirror 0.3, the same draw for both, so a seed's city is one in the two; sky 0.55), its layout (downtown, avenue, spires) and, per district of 70 units along the flight, two or three of six forms and one of three window finishes. Rooms change on their own slow clocks.
- **Places**: a tower stands on dry ground (never water, never a wall steeper than `STEEP`), clear of the flight's lane by its wall and of the other towers of its cell. Land that is all sea has no towers. The land's drift moves the standing towers in height, eased; one whose foot goes under water sinks. In the sky world a tower starts `SKY_DEEP` units under the cloud.
- **Enough towers or none**: over land a visit is a city visit only with `TOWERS_MIN` towers within `NEAR` units across of the flight's path in its first `NEAR_CELLS` cells (`settleCity`): else another layout, else no city. A layout named by a word is held. About one drawn ground or mirror city in five goes this way.
- **What a visit says**: `ctx.city` is `true` in a city visit and absent otherwise, from the city layer's build to the next one, for the layers that keep out of a city's way; `ctx.cityGap(x, z)` is how far a place is from the nearest tower, and `ctx.cityAhead(z)` says how far on a layer will ask for that ([web-voidgarden-even-frames.md](web-voidgarden-even-frames.md)). The ground never melts in a city visit (`layers/melt-plan.js` `meltGround`), and the liquid blobs rise only between the towers (`layers/liquid.js`).
- **The foot** (land only): the lowest few units of a wall fade to dark, and flat rings about the footprint, each vertex on the ground (`APRON`, `apronOf`), shade the ground where it meets the wall and lay the windows' light on it. No tower stands where a beacon does (`ctx.beacons.members`).
- **Before the camera**: a tower in the camera's path sinks below the eye (`sinkOf`, the same sum per vertex in the shader), so a shot never flies into a wall. It begins `SINK.ahead` units ahead and only `SINK.side` units to either side, so the fall is slow and a tower beside the path stands.
- **Windows**: one width of columns a face for a tower's whole height, so a twisted tower's rows run on through its segments. They are a grid in the shader, box filtered over the pixel's footprint; where a pixel holds more than a window the rooms' mean takes over. The seed and the face are rounded back before any hash. Under a look that outlines every edge (the blacklight, the neon lens) a few lit bands of floors stand for the windows.
- **Music**: beat events send a wave through the rooms (outward, upward or sideways, the order changing every 16 beats), hats blink the crowns, the bass raises one column a face, a drop lights the skyline and lets go. Silence, pause, mute, Still and reduced motion light nothing; a still fires nothing.
- **Cost and budget**: nothing is made until a visit has a city, and nothing before the scene's first picture. The meshes (one a form; on land their reflections, over cloud the foot light) compile beside the frame, with the world made ahead when there is one, else late, and then rise into sight; the land and the mirror share them. The reflections stay visible and are shed by their count. The `wfx` rung sheds the whole city, `water` under 1 the reflections.
- **Folding**: in about one city visit in six on the ground the land folds up through a build ([web-voidgarden-fold.md](web-voidgarden-fold.md)).
- **Words**: `?vg-debug=city:on|off|downtown|avenue|spires`.
- **Proofs**: `node/voidgarden-city.mjs`, `node/voidgarden-shared-visits.mjs` (with the blobs and the melt) and `voidgarden_city.py`.
