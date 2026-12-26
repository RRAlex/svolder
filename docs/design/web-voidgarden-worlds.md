<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the worlds

The scene shows one world at a time: the ground, or one of seven others (sky, space, underwater, tunnel,
grid, mirror, data). A world is a module (`worlds/<kind>.js`) over the same layers; the live VJ changes
worlds with a warp or, when the two have one, a journey (a continuous move of the camera). The theme's
page is [web-voidgarden.md](web-voidgarden.md), the VJ is in [web-voidgarden-vj.md](web-voidgarden-vj.md),
the camera, river and land in [web-voidgarden-flight.md](web-voidgarden-flight.md).

## The seams

- **The set** (`worlds/index.js`): a track's set is a run of worlds without end, each a seed, as the page's
  `scene` key walks them. `worldOf(seed, index, salt)` is the pure world `index` (0, 1, 2...) of the set a track
  `seed` (and a new set's `salt`, 0 for the first) makes: `{ kind, seed }`. World 0 is the ground (the track's own
  seed in the first set); each later world is the ground with chance 0.5 (0.52 past the first six), else one of the
  seven kinds at random, so about one world in two is ground (the conductor's choice, `groundLean`, brings the ground's
  share of the time to about a quarter). Nothing is kept per world shown. The director (`director.js`) walks the set: `state.world`
  is the index, `state.worldKind` the kind on show (it changes with `state.seed`, at black through a fade),
  `state.worldAt(i)` and `state.worldSeed(i)` read the worlds the VJ may jump to, and
  `jump(index, cover, events, kind)` takes `cover` `'journey'` as it takes `'warp'` (`kind` overrides the kind
  shown, for the `journey:` word).
- **A world module** is `{ name, off, flight(terrain), build(ctx, seed), update(ctx, frame), journey, dispose(ctx) }`,
  made by a factory (`createSky()`...) once for each mount: `createModules()` gives a fresh one of each kind and
  `createWorldRuntime(ctx)` (called by `layers.js`) builds from those, so what a world keeps lives in its factory's
  closure, never at module level (`MODULES` is the shared copy for what is fixed: `name`, `off`, `journey`).
  `off` the layer names hidden and not updated while it shows; `flight` the camera's flight line (null: the
  river's line); `build` runs after the layers are built for the seed; `update` runs each frame before the
  layers; `journey: { from, kind }` names the world a continuous move leads into it from. The ground has no
  journey and hides nothing. The runtime owns the module on show: `select(kind)` disposes the last, `build(seed)`
  builds the new, installs the flight line on `ctx.terrain` and tells the land and the chain to take the hooks,
  `update(frame)`. `prepare(kind, seed, frame)` makes a world ahead of that `select` and `build` (`kind` null lets it go;
  one world at a time; asking again for the same one does nothing; the world on show is not prepared, except that the ground is prepared again for another seed: its terrain set and atmosphere are made ahead; an abstract kind holds one build at a time, so a second world of its kind is not): the module builds
  and updates once on a scratch context (its own scene, hooks, terrain and land mirror; every other read falls through
  to the real one), the land wires one material per ring and the chain one pipeline for the hooks it made
  (`ctx.land.warmWorld`, `ctx.river.warmWorld`: the seed's water-kind sheet, taken by the river's `build` and freed by `releaseWorld` after the compile, `ctx.chain.warmWorld`) and all of it compiles in a scratch scene without drawing. On WebGPU the scene compiles once against each draw target of the post chain, with the camera's layers that target draws (`gpu.drawTargets`, `gpu.js` `compileInto`: the scene pass's target with every layer, the backdrop's target too where its formats differ), because a pipeline is keyed by its target's colour format, depth and samples; the canvas composites are keyed by the working colour space for the same reason. WebGL2 compiles as before. The `build`
  that follows for the same world and seed takes the bodies of a module that has `handOver(stage)` (the sky, space, the sea, the grid's horizon quad, the data columns: compiled materials that would cost a frame their shader build if made again; the twin makes them after the fill and the atmosphere, as a build does), frees the rest of the scratch module at once and builds the module for real; the programs and pipelines are found by their shader code in the renderer's cache, kept
  alive by the scratch twin's resources for 3 updates (the ground's frames count too: the layers tick the linger when the ground shows), and the land and the chain take what was warmed for their hooks (a
  swap of materials). The land also makes the seed's terrain ahead and fills the cache's second set from it
  (not for a world that hides the land); the `build` adopts that terrain and the cache swaps the set in. Any other `select` or `build` frees it all. The compiles of the renderer run one at a time
  (`gpu.js` `inLine`, capped at 15 s: `compileAsync` keeps its state in one slot, so two at once make a node build
  throw). A target, a pass or the renderer that a queued compile reads is freed only after the queued compiles have settled (`gpu.js` `afterCompiles`: WebGPU builds a pipeline from the target's depth texture when the compile's work item runs, and a texture disposed before that gives a pipeline with no depth format); the renderer keeps one context for all targets of the same formats, where a draw leaves its own textures, so each step of a compile puts its own target's back first (`gpu.js` `compileOwnFormats`) and any other target may be resized or freed under it; `waiting()` is true while a compile of a world made ahead (a dropped one too) is unsettled, and the scene holds the build of
  the layers, and the journey and its cover with it, up to a bar (the compile's node builds read what a build resets) (`createBuildHold`). A world dropped frees its module at once (a
  module holds one build) and the geometries and materials it made, and the land's and the chain's warmed ones, once
  its compile settled. A sprite's geometry is three's one, shared by every sprite, and is never disposed here. The
  tunnel's style picked on the stage is the style of the next real build of that seed, and is let go with a dropped stage.
- **The hooks** (`ctx.world`): `vertex(node)` takes the land ring's world position node and returns the one the
  vertex stage uses; `colour(node)` does the same for its colour; `post(texture)` takes the finished picture as a
  texture node and returns the node to draw. Each is `IDENTITY` until a module sets it in `build`, and the runtime
  puts them back before the next world. A hook is one function the module makes once (in its factory), the same
  each build: the land (`ctx.land.applyWorld()`) and the chain (`ctx.chain.applyWorld()`) wire their material
  again only when a hook changed, so the ground draws the nodes it always had at no cost. `post` is not in the
  composite: while it is not the identity the composite is drawn into a target of its own and the hook's node is
  the pipeline's output (a pass and a material of their own, freed when the identity is back; the pass draws at each render of the chain, so a still in a live frame's task draws its own; the chain draws the scene itself before any composite reads it, at one render depth with a hook or none, as three keeps render objects per depth and a hook taken or let go would draw the scene in new ones and build their nodes again), so a heavy world
  effect never sits in the shared shader as a skipped branch. A module that needs a pass of its own makes it in
  `build` and frees it in `dispose`. Screen-space maths in a hook states its y convention (`screenUV` is y down).
- **`wfx`**: the abstract worlds' own effects (their passes: haze, rays, a field). `frame.wfx` in `update` is the
  budget's `wfx` read once at the world's first frame after `build` and kept for the visit, so a rung given up
  applies at the next world, never in the middle of one (a phone starts with it shed). It gates a world's extras
  only: the body (the land, the geometry, the flight line, the layers it hides) never depends on it, so every
  world is reachable on a phone, and the conductor changes worlds whatever `afford.wfx` says.
- **The flight line**: the terrain seam has `flightX(z)` (default `riverX`) and `flightY(z)` (default 0);
  `motion.js` flies the line `flightX` and lifts the flight's target height by `flightY`; the clearance
  (`needAt`), the drag swing's hero spot and the hero (`layers/hero.js`) follow the flight line too. A world with a
  line of its own returns both from `flight(terrain)`. The world's build runs after the layers': a layer reads the seam's
  line and ground (the grid's and data's squash) at an update, never in `build` (the beacons: each update on a new `groundEase` step).
- **Journeys** (`vj/journey.js`): `JOURNEYS` the seven kinds (climb, climb-further, dive, approach, dissolve,
  flip, glyph-rise) and their lengths; `createJourney().step(dt, { from, to, cam, t }) -> { cam, k, done }`
  runs the move between two worlds (the pair's `journeyBetween`, the reverse when the module's `from` is the
  target); `MOVES[kind](pose, k, reverse, t)` is each kind's move of the camera, a straight pass for now: a lane
  fills its own and keeps the camera continuous (no step over 2 units in a 30th of a second). The conductor
  holds `V.journey` (`kind, from, to, reverse, k, switched`). The page's camera goes through
  `createJourneyCam().pose(cam, V.journey, t, epoch)`, which applies the move through `journeyPose(cam, J, t)` (the
  one path of the move, the runner's too) and bridges the switch: the new world's terrain moves the flight line,
  so the rig's camera jumps at the swap (tens of units, and the rig's own fall to the new ground after it); `pose`
  keeps the offset it saw when the layers' build count (`epoch`) changed during a journey, eases it to nothing
  over the journey's second half and never moves the camera more than `MAX_STEP` (1.6 units) in a call while
  it catches up. With the layers' terrain (`seam`) it keeps the camera `CLEAR` (2.4) over the land and `FLOOR_CLEAR`
  (2) over a world's `floorAt`; in view (cover under one half) the floor takes the step first: a held-back step ends
  on the line, the move along the land gets what is left of `MAX_STEP` and a step in the land ahead is climbed with
  the rest (never a stop). Over the `FLOOR_EASE` (9) frames nearest the
  journey's ends the lift is at most `FLOOR_RATE` (0.2) a frame plus `FLOOR_SLOPE` (2) a unit the camera is held back
  across the land: a rig on its own hard floor is not popped, a camera held over a hill keeps its clearance to the
  end and comes down by the step-limited catch-up after it (no floor once the journey is over).
  Calm allows every journey, `flip` too, stretched by 1.5.
- **The cover** (`COVERS`, `coverOf(J, out)`): each journey names the colour the picture goes to around the
  switch; the strength is 0 to 1 over k 0.18 to 0.46, 1 until 0.54, 0 by 0.82, so the land never vanishes in
  one frame (the world changes at k 0.5, under it). The post chain mixes the finished picture toward it
  (`tsl/post.js`, one mix under `If(cover > 0)`); a lane tunes the colours and may add to it. The dissolve and the glyph rise draw their own (below).
- **The conductor's world change** (`vj/conductor.js`): when the scene clock says it is due (`vj/scenes.js`), the candidates are the
  next four worlds of the set. A candidate's plain score is its kind's weight (`kindWeights(part, energy)`: the
  ground 1, calm favours sky and underwater, a dense drop tunnel and space) times up to 1.15 for its other kinds
  (land, sky, flora...) not shown lately. Among the abstract candidates the one whose kind was not shown in the
  last hour (the memory's `world:kind`) counts 1.6 times (`TUNING.kindFresh`); the ground is always shown, so freshness
  never decides between the ground and an abstract world: the best abstract world's plain score is set against
  the best ground's times `TUNING.groundLean` (1.08) and the set's `GROUND_SHARE` (0.5), which make the ground about a quarter of the time over a song (0.20 to 0.30 over the fixture songs)
  (the named tunables, `TUNING.kindFresh`, `othersFresh`, `groundLean`: judged at the look run). If the current world
  and the chosen one have a journey it is one candidate beside the warps in the change's pick; picked, it runs (`vj-journey`
  event; the world changes at its middle, `cover` `'journey'`), else the warp picked brings the world. A new track's fade takes the best of its first four worlds. Still
  and reduced motion change nothing; Calm stretches a journey by 1.5. The `journey:<kind>` word from a world that
  is not the journey's `from` chains through the worlds between (`ground`, `sky`, `space` for `climb-further`),
  one journey after the other.
- **The budget**: the rung `wfx` (group `vj`, after `vjfx`) is the abstract worlds' own effects (`wfx` above).
  Ladder version 7.
- **The words**: `world:<kind>` shows that world for every seed (the layers build it each time; a still
  shows it too); `journey:<kind>` forces a world change by that journey on a downbeat, as `warp:` does. The
  readout has a `world <kind> (hides ...)` line and the driver's `perf().world` says `{ kind, off }`.
- **The tables**: the flora and water tables moved out of `land.js` unchanged: `layers/flora-kinds.js` and
  `layers/water-kinds.js`.

## Ground

The ground no longer always follows its river. A seed draws one **form** (`layers/land.js` `FORMS`, `formOf(seed)`, its own
stream `rf<seed>`, so no other draw of the seed moves): `follow` (15 %: the river under the flight line, the land as it
was), `offset` (15 %: the river 45 to 100 units to a side of the line), `away` (20 %: the river swings 140 to 260 units off
the line and back), `plains` (15 %: no river, low open country), `open` (20 %: no river, rolling country) and `lake`
(15 %: the river opens into lakes under the line). `?vg-debug=ground:follow|offset|away|plains|open|lake` forces one.

- **Two lines.** `terrain.groundX(z)` is the flight line (the river's winding before the form moves the channel);
  `terrain.riverX(z)` is the channel: `groundX + off + away * sin(z * 0.0013 + phase)`. The mirror and the land seam carry
  `flightX = groundX`, `flightY = 0`, and the seam's `ground` object `{ flightX, flightY, groundY }` is what the ground world module
  returns from `flight(seam)` (worlds/index.js, hook line `0.43.0 2.2a`); a world that returns null follows the ground's line (`seam.ground.flightX`, else the river). motion.js reads `flightX` everywhere (the swing's hero spot, `needAt`, hero.js), so the camera flies the line.
- **No river** (`plains`, `open`): the channel's carve is replaced by a fixed place on the valley wall's rise (`reach`
  0.3 and 0.5), the fork is off (`riverS` 0), so there is no water; `plains` also cuts the relief (`flat` 0.82 to 0.92,
  of which `FLAT_CUT` 0.95 is taken from the height scale). The seam's `riverX` stays on the line. Marks, objects and beacons place by `flightX ?? riverX`; what is wet (pulses,
  waterfalls, the wet flag, the mist) stays on the river.
- **Offset and away** keep the river and give the flight line its own low country: the wall is damped by `cor` (0.8) within
  95 units of the line, and the terraces and rifts of the world are tamed there (`tame`).
- **The line's feature** (`gl`): a dry valley (the floor at 1.4, no water), a ridge (6 units) or open ground, 30 units to
  each side of the line, never over the channel (`bank`).
- **Ground level.** `terrain.groundY(z)` is the mean ground under the line over the stretch ahead (0 where the river is under
  it); motion.js measures the look from it (eased), so raised ground does not put the look inside the hill. The flora keeps
  clear of the line too, and the water's ribbon widens by `lakeAt(z)` (`river.js` `lakeIn`) so a lake is all water.
- **A lake**: the channel's half-width grows by up to 14 times in stretches picked by a noise of `z` (about a third of the
  line), the wall's foot moving out with it.
- **GPU twin.** The form is seven numbers in three uniforms (`fm`, `fm2`, `fm3`: offset, swing, flat, lake, swing phase,
  line feature, none, reach, corridor); `terrainFns` mirrors every branch, each behind an `If` on its weight, so a world
  of the river-follow form evaluates the same nodes as before at a weight of zero (the golden heights are bit-exact).
  The land cache passes the three uniforms with its other world numbers.
- **Other worlds' lines.** The sky and the underwater world fly the ground's line too (`seam.ground.flightX`, else the
  river; hook lines), so a climb or a covered change into them does not slide the camera sideways.
- **Dives need water.** `wetLine(seed)` (land.js) is true for `follow` and `lake` (as `ground:<form>` forces it). The
  conductor asks `journeyBetween(from, to, wetLine(ground's seed))` (hook line), which refuses a dive on a dry line, so from
  the other forms the underwater world is reached by a covered warp, and left by one.
- **First step.** The flight's first step starts at the clearance the ground ahead asks (`motion.js`, hook line), so a
  hill at the start never holds the camera inside it.
- Checks: `voidgarden-terrain.mjs` (golden heights of the old form for 48 seeds recorded from the base, form shares, the
  shapes, clearance over 40 seeds per new form, flight never inside a hill, statistics against the river-follow base);
  `voidgarden_land.py` (the vertex function is the mirror per form, at the river and under the line; each form draws).

Lane 2.2b (land types and shapes): not yet.

## Sky and palette

Lane 2.3: sky moods, colour programs and palette pairs. Not yet.

## Flora and water

The flora table has 14 rows (`layers/flora-kinds.js`), the water table 8 (`layers/water-kinds.js`); every row
has a `word`.

- **Plants**: five kinds past the seven trees, numbered after them (`KINDS`): 8 mushroom (a pale stem under a wide
  cap that glows with the highs), 9 kelp (ribbon strands that sway about three times as far as a tree), 10 cable
  (ribbon arcs with light running along them, faster with the mids), 11 lightpost (a thin pole under a lamp head
  that glows), 12 cactus (a column with two ribbon arms). Each is one instanced mesh like the trees (lathe or
  ribbons, `STEMS` names a turned kind's stem rings) and a silhouette in the far sprites. The plants' silhouettes
  are a far-sprite mesh of their own, and their near meshes start hidden: both are visible only while a world
  plants them and for a second compile the page makes after its first draw (`layers.showAll`; the first compile holds none of them), so the first world that plants one builds nothing at its first frame, and the trees' sprite shader holds none of their shapes. Rows: mushroom glade, kelp forest, cable
  thicket, lamplit lanes, cactus flats (`flora:mushrooms|kelp|cables|lightposts|cacti`).
- **Kelp is the underwater world's**: `KELP = { kind, word, row }` is exported by `flora-kinds.js`; the world
  reads it by name and draws kind 9 as its plants.
- **Picks**: the land's bag draws from the first nine rows only (`CLASSIC`), so a seed's classic picks and the
  plain reference terrain are as they were; a world then takes one of the dry-land rows (`LAND_ROWS`: the later
  rows without the kelp forest, which is the water's) with chance `NEW_SHARE` (0.4), never the row the world before
  took, from its own stream (`rf<seed>`, two draws a world, in `land.js`). The water is the same: the first draw
  of `water:<seed>` picks among the first four rows as before, a second one (under 0.35) takes a later row.
  `waterIndexOf(seed)` is the one pick; the conductor's `kindsOf` names it.
- **Water**: four surfaces past the water (`k` 1 to 4): ice (a pale lid, glossy sky, white cracks, opaque), oil
  sheen (a dark slick with a thin-film rainbow that follows the view angle), lava (a dark crust over glowing
  fissures that flow and beat with the bass, opaque), data stream (columns of blocks of light in the palette's two
  colours running down the river). Each is a material of its own (`makeMaterial(k)` in `river.js`): the
  river's colour graph holds only that surface's code, a material is made the first time a seed needs it and kept,
  and the build swaps the mesh's material (kind 0, the water, is the shading as it was). Rows: frozen river, oil sheen, lava flow, data
  stream (`water:ice|oil|lava|data`).
- **The words**: `flora:<word>` plants that row in every world and `water:<word>` gives every river that water
  (every row has a word, the old ones too: `pine`, `mirror`...). The flora density still sheds on its rung
  (`budget.flora` thins the cells evenly, the new kinds too).

## Sky flight and space

- **The sky** (`worlds/sky.js`): a sea of cloud drawn from the land's height field, reached by `climb`. The land,
  the river and the flora are hidden; the sea is a grid of its own (144 cells a side, 330 units to its rim, cells
  widening outward) that follows the camera in steps of 8 units and takes the terrain's smooth height (the land's
  node at three octaves) at each vertex: `seaLevel(h, puff)` = `cap` x (1 - exp(-`follow` x h / `cap`)) +
  `puff` x billow, so the hills are the swells, a cliff levels off at `cap` (9 units), the river bed is a clear
  lane and two noises ride on top (their height `puff` 3, seeded in scale, amplitude and drift, fading toward the
  rim). The grid's cells are spread by `warp` (an exponent of 2.1: fine near the camera, 4 to 10 units at mid and
  far range). The fragment lights it from the sky layer's own light (sun, ambient, fog) with a normal from the
  noise's derivatives; the sky and ambient terms are pulled 0.6 of the way to their luma (`SEA.grey`), so the cloud
  is white in the sun and carries the palette's tint in the shade; the sky layer stays. The camera flies the river's line `lift` (11 units) above
  the land's own clearance, so it is always over the highest billow under it; the flight object also exposes
  `floorAt(x, z)` (the sea's top there), which the journey camera keeps itself over while a climb moves it. Extras (`wfx`): 220 soft puffs of cloud
  in a wrapped box of the air, none close enough to blot the view.
- **Space** (`worlds/space.js`): the land, the river, the flora and the sky layer hidden; the world writes the sky
  layer's light itself (`ctx.shading.sync`), so the mood, the palette and the sun keep moving. Stars: three wrapped
  fields of sprites at depths 56, 130 and 330 units (600, 1400 and 2800 stars), so the near ones stream past the
  flight in seconds and the far ones hardly move; a dome of noise (four octaves) coloured from the palette pair is
  the nebula, its sample point moving a little with the camera, with a pale band of the galaxy across it on a
  seeded axis; both breathe with the loudness and the bass. The camera floats 19 to 31 units up on a line of its
  own (a slow wander of x and height, phased by the terrain's river); that height adds to the rig's clearance over the
  hidden land, so the camera rises over hills it does not show. Extras (`wfx`): a second nebula layer, nearer,
  that moves faster against the first, and 480 specks of dust that streak by close to the camera.
- **The wrapped field** (`worlds/field.js`): each sprite has a fixed place in a box (a hash of its index and the
  field's seed) and the box wraps round the camera, so the field never ends and costs the same wherever the camera
  is; the position is computed in the vertex stage (nothing is stored or stepped) and an instance fades toward the
  box's walls, so a wrap never pops. `wrapAt` / `edgeFade` are the pure sums the shader repeats.
- **The climbs** (`vj/journey.js` `MOVES`): `climb` lifts the camera 26 units over the middle with the gaze rising
  20 more and a small lean that rights itself at the middle; `climb-further` lifts 50 and raises the gaze 32 with the
  view widening 12 degrees. Each is a smooth bump (nothing at either end, flat at each), the same both ways;
  the cover (cloud-white, then the dark of space) hides the swap of the terrain at the middle, and the journey
  camera bridges its jump.
- **Cost**: the sea is its own mesh and material that exist only in the sky world (no branch in the land's
  shader); it takes three octaves per vertex, not the land's eight per fragment. The stars are 4800 instanced
  sprites and the nebula one dome; extras are made at the world's first frame only when `wfx` is on.

## Underwater and mirror

- **Underwater** (`worlds/underwater.js`, `tsl/underwater.js`), reached by `dive`, hides the sky, the river and the
  flora and keeps the land as the seabed, its own river-less ground (the land layer builds a plains form for a seed
  whose ground has a river). The vertex hook sinks it (`seabedY`: the land's relief less `SEABED.drop`, never above
  max(land, 0), the dry level the camera's clearance is measured on); the colour hook is the water (red absorbed, a soft fog to the deep colour
  from 60 to 260 units, caustic filaments that a kick pulses, their scale and turn the visit's own, as are the shafts' ray count). The `GRADE` keeps 0.5 of each mood's deep colour and 0.4 of the land's lit colour and of the life's (sprites and glints). The flight is the ground's line 1.5 lower. The far
  surface is a plane `SURFACE_RISE` (48) over the camera (a window straight up, its own shimmer read out to a fog of its own, `SURFACE_FADE` 140 to 310); the bubbles are 240 sprites in a box around the camera
  whose place is a function of the instance and the clock (nothing stored); the kelp is the world's own: strands of
  glowing sprite segments in a window of `KELP.rows` rows along the flight (a row is a pure function of the seed
  and the row, placed when it comes into reach, written in place, sent only when a row changed). It replaces the
  flora layer (the trees cannot be forced to a kind from a world; the flora table's own kelp, `KELP` in
  `flora-kinds.js`, is for the ground). The scene's background is the deep colour (`WATER_DEEP`) while the world shows, and the land (from `FADE.from` to
  `FADE.to`) and the surface plane both fade to that same colour before their edges, so the horizon is no strip.
  The post hook (`createHazeHook`: the picture rippled by travelling light, tinted, hazed with depth, shafts from the
  surface at the top of the screen) is set at the build when the last visit's `wfx` allowed it (the first visit counts as allowed) and the first
  frame takes it away when `wfx` says it is shed: the body never depends on `wfx`, a shed rung is the plain render with
  the seabed and the water's colour. A world's hook sits under both of the chain's composites (the full and the lean,
  each drawn into its own target), so a world alone at rest draws the lean one.
- **The dive** (`diveMove`): the camera dips by `DIVE_DEPTH` and the view tips down by half as much in a bell shape, 0 at
  both ends, so each world's rig puts the camera where it is at the ends; the sea's green covers the switch. The dip
  is held small until the cover is half up (k 0.2 to 0.5) so the camera never sinks into the bank land before it.
- **Mirror** (`worlds/mirror.js`, `tsl/mirror.js`), reached by `flip`, hides nothing: the land is drawn twice by
  mirroring the finished picture about the horizon (a post hook of one sample). The lower side
  is the scene, the upper side its reflection, so the land hangs over the land. `horizonY(cam)` is where the true
  horizon is on the screen (y down: level is 0.5, looking up lowers it) and `mirrorSide` the line through it, turned by
  the camera's roll about the centre of the screen, in aspect-corrected units. The line is clamped on the screen
  (`LINE_MIN` to `LINE_MAX`, `lineY`): a camera looking steeply down has its horizon above the picture, so there the
  line stays at the clamp and the picture is a fold through the land, not land hung over land (the look run judges it).
  With `wfx` the reflection ripples away from the line, fades and takes the palette's tint with a glint along the line.
  One hook serves both: `rich` is a uniform (1 while `wfx` allows, the last visit's word at a build), in force from
  the build (a still has no frame), so the first frame never swaps the hook and the chain compiles it once.
- **The flip** (`flipMove`): one full turn of the roll (the other way when reversed), the camera itself not moved; the
  picture is upside down at the middle, under the white cover. At Calm the conductor reaches the mirror by a covered
  world change instead (no turn), at Still and with reduced motion by none.

## Tunnel

The land's own ring, bent into a tube (`worlds/tunnel.js`, the shader twin in `tsl/tunnel.js`); the land layer, its
terrain cache and its art modes are untouched, so the walls are the ground's shading seen from inside.

- **The bend** (`bendOf`, the vertex hook): a ring vertex keeps its flat place `(x, h, z)`; `u = x - path(z)` becomes an
  angle `phi = u / arc` (clamped to a half turn each side, so the far vertices fold into the roof's seam) and the
  vertex goes to `path + (a - d) sin phi`, `axisY - (b - d) cos phi`: an ellipse (`a` 34 wide, `b` 22 high) round the
  flight line. `d` is the push of the land's height (rock bulging in, up to 3.2 units, full at height 18) and of a
  rib every 36 units (1.6). `arc` is 14 so the whole circumference (88 units) is inside the nearest ring's reach
  (72 each side): the land's ring cut-out measures x in world places and would leave a hole in the roof otherwise.
- **The flight line** is the tube's: `path(z)`, two waves of the seed (10 and 4 units, 340 and 131 long). The axis'
  height follows the camera's (smoothed over 1.2 s, never more than 4 units off it, the camera 0.55 `b` under the
  axis), so the tube is round the camera whatever the shot's altitude (the high shots fly 48 units up, the low ones
  skim); the first frame of a visit is at the camera at once. The centre follows the camera across too: `axisX`
  starts at the camera's offset from the flight line (the journey leaves it up to 58 units off) and eases back to
  the line over 1.2 s, the camera never more than 17 units from the centre. A build unprimes the axis, and until the
  visit's first `update` the flight reads the flat ground's floor, so a still does not depend on the frames before
  it. The tube is also the camera's cross-section to roam (the flight note): `seam.tube` is `TUBE`, `seam.roamY`
  the part of the camera's height the axis does not follow. `seam.height` is the tube's floor while the world shows (the lower wall plus the most the walls bulge, so
  the flight's clearance covers them) and is put back on dispose; `off` is the river, flora, beacons, marks and
  objects (they stand on the flat land or along the river line).
- **The look** (colour hook): the land's detail (and its art modes) lit by the palette's two colours round the wall,
  a glow at each rib, a lane down the floor, a strip along the roof, the far end falling to nearly black at 330
  units. The beat's pulse in the lights is the extras, gated by `wfx` and Motion (`light`).
- **The approach** (`approachMove`, `MOVES.approach`, 8 s): going in (ground -> tunnel) it flies into the cave mouth (the next
  bullet); with no mouth to fly into (no terrain seam) and on the way out (tunnel -> ground) the camera rushes on 12 units, dips 2 and
  the lens opens 12 degrees over the first 55 %, then settles back; everything is still at k = 0 and 1. The lens opens 12 degrees at
  the middle either way. The world changes in the middle and the journey camera bridges the terrain swap as for every
  journey, and keeps the camera 2.4 units over the land under it (and 2 over a world's own `floorAt`) while it does (`pose`'s `seam`).
  Leaving is as it was: the same rush and dip, the cover's own old timing (a kind's cover numbers apply to its forward journey only), no mouth (reverse is left as it was; flying out into daylight is not built).
- **The cave mouth** (`worlds/cave-mouth.js`; the layer `cavemouth`, drawn in the backdrop with the land): going in, a mound of rock stands
  on the flight line ahead, its front cut by a round opening with a rough edge that bores 18 units into the hill. The hill is an ellipsoid
  (62 to 80 wide, 28 to 38 high, 50 to 64 deep, the opening 8 to 11 across, all from the visit's seed: `shapeOf`) written into one mesh of
  1.5 thousand vertices (the same arrays, rewritten in place for a seed, never a new buffer), its face lumpy, the opening's rim waving
  (`rimAt`). One draw (`count` 1) in the journey's first half, `count` 0 otherwise (the mesh stays visible, so the scene's compile
  warms it with the first frame of the page and its first frame builds nothing; a phone draws the same mesh). Its colour is the ground's
  own light (the sky layer's shading nodes: sun, sky, fog, the height mist), the rock in a grey-brown mixed with the palette, lit from the
  camera's side whatever way the mood's sun lies (a sun behind the hill would leave a silhouette), dark at the lip and black down the
  bore, coming out of the haze over the journey's first fifth.
  The move plants the mouth (`MOUTH`, the record the move, the layer and the tunnel share): while `k` is under 0.15 it follows the rig,
  placing the pole (the middle of the rim) 7 units before the goal, the goal where the rig will be when the camera is in (`k` 0.46, at the
  rig's measured speed, 10 to 30 units a second) on the flight line, the floor the highest terrain over the patch. From then it is planted.
  The camera keeps the rig's pace along the flight, corrected toward where the plan had the rig (so it is at the goal exactly at
  0.46 whatever the rig's pace did), and is lined up on the bore's axis in height and across by 0.26 and looks down it: it passes inside the rim
  at about k 0.40 and is 7 units in the bore at 0.46. The cover is the dark inside: it rises later for this kind (0.32 to 0.46:
  `COVERS.approach.from`) so the hillside is seen first, is full to 0.52 and clears by 0.64 (`fallFrom`, `fallTo`) so the tube's first
  metres show. The tunnel's real build ends the way in (`MOUTH.entered`): the camera is released to the old rush (the journey camera bridges
  the rig change), and the hillside is gone (a build made ahead on a stage leaves it alone).
  The first metres: the tube's colour hook adds daylight after the surface's colour (so every fill surface wears it): warm, on the wall's
  own rock (the land's shaded colour, a seventh of the surface's colour kept), `1 - smoothstep(36, 72, entry - z)` along the flight from the entry
  (`daylightAt`: full over the first 36 units), times a strength (`mouthK`) that is 1 until the cover has lifted (k 0.64) and eased to 0 by the
  journey's end (0 outside this journey and on the way out). Two uniforms (`mouthK`, `mouthZ`) in the graph every tube already has: the take adds no build for it.
  The hill is made once with the layers; at rest it makes no draw (the count-0 mesh is still in the render list and the node update) and in the first half of a journey one small draw.
  The plan measures the journey's own length (a Calm journey is longer) and the pole's x is drawn toward the rig's heading (most of the way, 12 units at most off the flight line). A crash hit (`vj/timewarp.js`) does not push the camera while the steer runs.
- **Proofs**: `node/voidgarden-cave-mouth.mjs` (the hillside on the flight line ahead, the opening where the camera is steered, the camera inside the rim and
  never in rock over 32 runs, the cover full only with the camera in the bore, the light full at the entry and none past its reach, the same seed
  the same hillside, one mesh in the first half only, nothing per step allocating) and `voidgarden_cave_mouth.py` (the hillside in the picture, the view dark at
  the cover's peak, the first metres lit, no node build or pipeline on the hillside's first frame and none added at the take).
- **Proofs** (the tube): `node/voidgarden-tunnel.mjs` (the mirror closes the tube; the camera stays inside the ellipse over 60 s
  of every section with the drag's swing and the timewarp's moments, against the real bent wall; the approach keeps the camera inside the wall and over the ground, both ways; the approach is continuous through the rig, the journey camera and the
  swap; hooks installed and put back; nothing per frame allocates) and `scripts/web-checks/voidgarden_worlds_tunnel.py` (the shader's
  vertex function read back against the mirror). The tunnel's second kind, the sponge corridor: [web-voidgarden-sponge.md](web-voidgarden-sponge.md).

## Grid and data

Lane 2.8: `worlds/grid.js` (reached by `dissolve`) and `worlds/data.js` (reached by `glyph-rise`). Both leave the
land on and hide only the flora; each is the land's two hooks plus the terrain's `height` put through one
function, so the camera, the beacons and the hero stand on the ground the land shows (`build` puts the function on
`ctx.land.mirror.height`, `dispose` puts the old one back; the land's GPU nodes never read that property). The
function follows the journey's live mix (grid) or rise (data), 1 at build, so the CPU height is the drawn one at every
step of a journey (`mirror.groundEase` carries it to the beacons, which rank their places by `rankHeight`, the same function at ease 1, so they stay put); the bed below the water is left as it was in both. Time is the scene's (`frame.u.time`):
mute and pause hold the swell, the rings and the glyphs, Still and reduced motion stop them.

- **Grid.** The land's height is squashed to `relief` (0.08 to 0.22 by seed) above the water; the colour hook draws
  a lattice over the dark lit ground (the ground fades to the land's own fog colour toward the horizon, so no
  band shows there): a style by seed, `square`, `diamond`, `triangle` or `nodes`, a bright line every 4 to 7
  cells, the palette's near colour at the camera and its far colour at the horizon, lines about a pixel wide at any
  distance. A kick (a `beat` event; the downbeat full, the others 0.45) sends a ring out from the camera at 64 u/s
  for 2.6 s: the lines brighten in it and the ground swells (never where the ground is at the water, so the river
  stays); a slow swell of the bass rolls under the flight. The ring and the swell are the world's extras (`wfx`):
  Calm halves them, Still, reduced motion and a shed `wfx` stop them. The flight is a slow S (`gridLine`).
- **Data.** The land is a fraction of its height (0.35 to 0.6) in terraces of 1.6 u, scaled by the rise. The colour
  hook shows one character of the marks atlas (`ctx.atlas`, the layer's signed-distance letters: this world makes
  no atlas, and a character stands upright for a camera looking toward -z) in each cell of 1.5 to 2.3 u. The
  style by seed moves them: `rain` (a head runs toward the camera down each column, a tail behind it), `ledger` (rows of
  five-cell words sliding sideways, each row its own way) or `static` (cells flickering on and off). Over it, 28 screen
  columns stand beside the flight (7 to 45 u off its line, 16 to 42 u tall, 1.6 to 4 u wide, a frame and falling
  glyphs): one instanced draw added to the scene by `build` and freed by `dispose`, placed in the vertex stage by the
  camera's depth and the lattice hash (`columnSlot` is its twin in JS); a column behind the camera comes back 260 u
  ahead on the other side, out in the fog. They are `wfx`'s: a phone has the land only (the count is set at the
  world's first frame).
- **Journeys.** `dissolveMix(J)` and `riseOf(J)` are 1 for a still, a warp or a forced world and ease in over the
  journey's second half (the world changes at k 0.5, under the cover); the way out takes them back over the first. The
  moves (`moveDissolve`: the camera lifts and looks down; `moveGlyphRise`: it sinks, tips up and surges) are smooth
  bumps, the same one in both directions, with nothing at k 0 and 1, so the camera is continuous (no step over 2 u in a 30th of a second; a real-rig
  case in `voidgarden-world-griddata.mjs`).
- **Words.** `grid:<style>` and `data:<style>` keep one style (`isGridWord`, `askedGrid`, `isDataWord`,
  `askedData`); with `world:grid` / `world:data` they show it for every seed.
- **Wave 3's homes.** The bike's light walls stand on the grid's flat ground; the terminal tower stands among the
  data columns.

## Retuned looks (0.43.0 L2.3, from the look run)

The picks are `worlds/looks.js` (pure: `pickOf(seed, palette, salt, n)` hashes the seed and the palette's two hexes; `tinted`
turns a palette colour toward a mood's hue by `1 - weight`, so a mood stays itself and still follows the palette). Each world
picks once a visit, at its first frame (the palette is the frame's; the tunnel and the grid at their builds, from the
uniform block's eased pair: the land is wired with the tunnel style's own colour hook and the grid's horizon quad exists
with the world, so a pure frame sees them); the colours follow the palette after that. The eased pair moves between a
world made ahead and its take, so a grid built on a stage records its horizon and the next real build of that seed takes
it: the take draws the program made ahead (a dropped stage's pick is let go). A still (`frameFor`) sets the
eased pair to its own palette before the layers are built, so its picks never read an earlier frame's. The addresses'
words force a pick: `underwater:<mood>`, `tunnel:<style>`, `grid:<scheme>`, `horizon:<name>`.
- **Underwater**: six moods (`WATER_MOODS`: teal, violet, amber, midnight, kelp, red). The water's colours (`deep`, `light`,
  `glow`, `fleck`, `absorb`) are float uniforms of a bag per namespace (`waterBag(S)`, `setWater`), read by the unchanged helpers
  `deep(S)`/`light(S, u)`, so the haze hook and the surface took the mood without a new signature; absorption keeps the mood's
  channels. Added: 14 jellyfish (a bell and four tentacle dots, sprites in a box around the camera), 150 flecks that flash by a
  per-fleck threshold on the beat events (`bag.beat`, set by the world, Still and Calm honoured), a second caustic sheet in the
  jellyfish's colour; the objects are `wfx`'s and free with the world.
- **Tunnel**: eleven wall surfaces (`rings`, `hex`, `veins`, `data` and seven more, [web-voidgarden-fill-worlds.md](web-voidgarden-fill-worlds.md)) that the fill kit changes along the flight; without the kit, or with `fill:off`, one of the first four picked at the build, each its own colour hook (`colourOf(style)` in `tsl/tunnel.js`; only the picked
  one is wired into the land); the lamps' colour
  wanders between the palette's two and a third turned from them with a phase that steps on beat events (`lamp`).
- **Grid**: six schemes (`GRID_SCHEMES`) give the lines' near and far colours (uniforms `near`, `far`, `sun`); the horizon is one
  backdrop quad (`tsl/horizon.js`: a setting sun, a ringed planet, a mountain wireframe; `none` makes no quad) on the backdrop
  layer (depth-tested against the land), made at the build and freed with the world (it is `wfx`'s: not drawn when the rung
  is given up).
- **Data**: the land's field is code (`tsl/code-text.js` `codeCell`: lines of ragged length in tokens of five cells, keywords,
  numbers, comments and names inked apart), in sparse streams (`STREAM`: a 14 u lane, a 110 u segment, 0.3 of them held) of three
  sizes; the columns are 22 glass cubes (2.6 to 6 u wide, 22 to 56 u tall; faint tint, sheen, lit edges, code scrolling up inside, a
  prompt row whose cursor block lights on each beat event and falls; half lit and steady in Still).
- **Journey covers**: the dissolve's and glyph rise's are their own (`COVERS[kind].own`; the post composite gets strength 0 for them, the camera reads the whole), run by
  `layers/journey-cover.js` (`tsl/cover.js`) only while the journey does (`ctx.journeyCover.force(J)` for the checks). The glyph rise is a quad of three layers of rising
  glyphs in both palette colours over a dark gradient, opaque at the peak (`coverPixel` its pure twin). The dissolve carries the two scenes and nothing else: a pass of the
  chain's over the finished picture (`ctx.chain.dissolve`), four layers of lines, each one colour across its width, the picture at its centre; at the switch the old picture
  is held and lines and gaps go from it to the new live one, then the lines thin out (`COVER.dissolve` `rise`, `take`, `thin`; `dissolvePixel` its pure twin). Its materials compile when the journey starts and it draws once they have; the `vjfx` rung sheds it as a candidate.
- **Proofs**: `node/voidgarden-looks.mjs` and `voidgarden_looks.py`; the drone cases are in `voidgarden-objects-fire-flyers.mjs`.
