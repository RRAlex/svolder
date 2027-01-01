<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the lenses and the objects

The content the music brings into the scene: the lenses in the post chain and the objects in the world. The
theme's page is [web-voidgarden.md](web-voidgarden.md); the scope and the marks are in
[web-voidgarden-music.md](web-voidgarden-music.md). One heading per part; each part has
its own heading and builds on the seams below.

## The seams

- **Six object groups.** `layers/objects-plan.js` `CATEGORIES` has space, fire, flyers, art, film and light show.
  Every new kind's name is registered there (25 kinds, each group module's `KINDS`), so `?vg-debug=obj:<name>`
  parses and forces one; the old kinds keep their drawing in the plan and their place in `NAMES` (a kind's seeds
  hash its index). A seed still picks two or three of the five old groups; the light show joins on a drop.
- **Group modules.** The drawing of the new kinds is split into `layers/objects/{space,fire,flyers,art,film,
  lightshow}.js`, each `{ kinds, build(ctx), update(frame, out) }` made once for a mount by `createSpace()`
  and its siblings. `build` may return a three object for the layer's group; `update` runs after the plan's step
  (the light show has `step(frame, out)` there instead and `late(frame, out)` after every layer's update, which reads this
  frame's air; its `update` runs both, for callers with no layer order) and writes into the plan's tables through `plan.draw` (`put.light / puff / body / glyph`, `moment(kind)`,
  `vis(kind)`, `react`, `t`, `cam`, `qs`, `help`). A module's `TRAITS` give the plan a kind's life, size factor,
  sky depth and whether it moves across the world. A kind is picked by the music only once it is in the
  module's `READY` list; a stub draws nothing and is never started on its own, but `obj:<name>` still forces it.
  A module's `TAKES` lists the old kinds it draws itself (flock, bike, tower, comet, planet, blackhole: empty
  until a lane takes one); the plan writes nothing for them. `vis(kind)` is 0 for a kind that is not showing,
  `size(kind)` applies a kind's size trait to what is put until `size(null)`, and a new kind's light phase is set
  at its start, so a body reads finite light fields.
- **Worlds prefer groups.** `WORLD_PREFERS` is keyed by the worlds' kind names as strings (the plan's `worldKind`
  input is `ctx.world.kind`; none: no preference): space objects in space, mantas and jellyfish underwater,
  the bike and the car on the grid, the tower in data space, balloons, paper planes, birds and kites in the sky.
  A preferred kind joins the pick and weighs three times its section's wish (`candidatesOf`, pure). The light
  show joins every pick on a drop, in any world.
- **Three lens slots.** `tsl/lens.js` holds the lens's uniforms as today's scalars (slot 1, the director's lens)
  plus arrays of three (`slots`); the composite loops the slots (`Loop` over the slot index, the lens body
  emitted once) and a slot draws only while its strength is above 0, so slots 2 and 3 cost nothing at rest. The
  slots' states come from `lens.slots` (the lens director's, see Lenses below) through `levelsOf`, cut
  to the budget's `lenses` rung (3, 2, 1: the last group of the VJ rungs) and to nothing in Calm. Only slot 1 can
  be the pure black-and-white Ikeda, so it and the barcodes stay at most half opaque together.
- **`u.dim`** (0 to 1, 0 at rest) is the eclipse's dimming: the sky's light goes down and the land's goes cool
  (`lib.dimSky`, `lib.dimLand`, read on one marked line each in the sky and land shaders).
- **The light cue** is the rig's own running cue `{ kind, amp }`: `lightCueOf(ctx)` (`layers/light-cue.js`) reads
  `ctx.lightRig?.()?.cue`, a fixed empty cue while there is no rig, so a still after live play sees none.
- **Debug words.** `lenses:<n>` (1 to 3) parses into `asked.lenses`; the lens director reads it. (`beacon:<kind>` is
  the beacons lane's.) `node/voidgarden-content.mjs` proves the seams.

## Lenses

**Lenses.** A lens is a style drawn inside a shape, up to three at a time, by the post chain's composite (no
target of its own: the shapes are signed distance fields in the shader). A big graph costs even where its
branches are skipped, so a lens costs nothing only where the lean composite draws (at rest). While lenses are
the only effect in force the post chain draws a lens composite: the lean one with the lenses of the moment,
built for their styles (each slot's style a constant, one style's code and no chain of branches; `tsl/lens-plans.js`
keeps at most twelve, one per set of styles, least recently used out, never one still compiling or just drawn).
A lens inside a world draws its lens composite too, into the world's target like the lean one. A composite is made for one of the two targets: each target has its own twelve, which stay while the picture goes into the other, and `warmWorld` builds the plan in use for the one the next world draws into. Each is compiled as the draw renders it (`compileNow`, in line with the renderer's other compiles) when a pick draws, and the full composite (the chain over every
style, in a loop over the slots) draws the lens until it is ready; with a moment, a hit, the drift or any other
effect in force the full composite draws, as ever, and the lean composite draws the moment no lens is. Only on
WebGPU: on WebGL2 a lens keeps the full composite and nothing is built (measured on SwiftShader, settled: -36 to -79 % frames against lean rest).
`layers/lens.js` is the
pure half and `tsl/lens.js` the shader. The first fifteen styles are the Ikeda, thermal, dither, type,
kaleidoscope, mirror, chromatic split, CRT, pixel sort, slit-scan, posterize, toon outlines, halftone,
fisheye and shattered glass (the next fifteen below, then four looks, colour split, datamosh, VHS and prism, in
web-voidgarden-lenses.md); the first nine shapes are the ring (the main Ikeda form, round the sphere, which
follows it), circle, triangle, hexagon, band (a bar of five forms: [web-voidgarden-lens-forms.md](web-voidgarden-lens-forms.md)), irregular blob, the sphere's own outline, the side strips
and the full frame (for a bar). The director picks a lens per section from the seed and the music: a
section's entry starts a run of picks, each lens runs a few bars and rests a few (a drop's are the
shortest; a full-frame lens one bar), each starting and stopping on a bar's start, and the next pick
follows; nothing is drawn in Calm, while muted or while paused, and `frame(seed, t)`
stays pure (the picks are streams of the seed and the pick's number). The Ikeda is weighted by how
noisy and dense the music reads (the spectral flatness, with the flux's share): about 35 % of the picks of
a noisy dense track and 1.7 % of a quiet one's, which gets the soft styles (mirror, fisheye,
kaleidoscope, thermal, posterize, halftone); the harsh ones (pixel sort, shatter, split) follow the
energy. The Ikeda's inside is columns of data scrolling at their own speeds and rows of bits that
change 45 times a second, half of each column white and half black, so its mean light stays steady. It
is tinted to the palette and part transparent with the land through it, and pure black and white only
on a drop of a noisy track; the pure black and white and the side strips never pass half opaque, whatever the
amount (the first look run: only the harsh barcodes were too much), while the tinted Ikeda keeps 0.88. The toon
style stays about half as long as the others (busy for long), per song and seed like the rest. The old barcode accent is the same field in the side strips, drawn on its own after the lens so both
play together (it keeps its strength, its accent family and its place in the grit step), and a phone sheds a lens with the grit
step. The side bands (layers/bands.js, tsl/bands.js) are the field's rectangles at the picture's sides, for the barcode accent and the
`strips` lens shape alike: four forms (a thin band, a split pair, a sweep that travels across, a beat column that steps to a new
place and height on each beat event, none without one), a side, a height and a width drawn per appearance from its seed, and a
morph over the band's life (wider and lower, or narrower and taller, a share of them turning from a column into a bar), widened by
the hats' sparkle. The rectangles are shader uniforms (two for the accent, two a lens slot); `?vg-debug=bands:thin|pair|sweep|beat`
holds the barcode on in a form (`-turn` after the form: one that turns from a column into a bar), its life looping over the accent's own 0.6 s. Void Garden has no flash limit, so nothing gates a lens. `?vg-debug=lens:<style>,
shape:<shape>` keeps one on (`pure:1` makes the Ikeda the drop's pure black and white), for stills and look runs.

### The two text styles (type, ascii)

They replace the falling code (`glyphs`, `rain`) in place, so every style number stands; the words are `lens:type` and `lens:ascii`.
They take turns: a draw that lands on the text style drawn last in a track takes the other one (`lastText` in `pickLens`,
`pickExtraLens` and the director's plan; every style keeps its weight, so no other pick of the track moves). The type takes only
the full frame, the one shape that holds its block (a band, a letterbox's bars and the others cut it to fragments); a use's seed
turns its layout and scales its lines by up to 12 % either way. The letters are read as a cubic B-spline of the atlas (four taps).

- **Type** (`layers/glyph-lens.js` the feed, `tsl/lens-type.js` the shader): the track's title, then its artist, as words in groups of one to
  three (a group never mixes the two), set large on up to three lines of the marks atlas with soft edges (never under a pixel and a half),
  in the palette's roles (the first line lit `colA`, the second `colAccent`, the third `colB`, a thin `colB` rule above) over the dimmed
  picture. Four layouts (low left, centred, high right, stepped) turn over on a drop. The words change only on beat events: a snare cuts to
  the next group (rows of the type slip sideways and settle), and so does every second bar start with no snare in between; a kick pops
  the size. A still, Still and a frame with no VJ draw the fixed fixture title (`Midnight Run` / `The Fixtures`, layout 0), which
  nothing moves; no live title ever enters `frame(seed, t)`. A live frame with no track draws no letters.
- **ASCII** (`tsl/lens-ascii.js`): the picture as a grid of small atlas characters, heavier where it is brighter, from one of three ramps and
  at a cell size of the use's seed; the grid drifts, the brightness breathes and shimmers, a kick lifts it. A cell's colour is the
  picture's own mixed with `colA` and `colAccent` over a dark ground of the picture and `colBase`. Its ramps are ordered by a table of the
  glyphs' ink (`INK`), pinned by the node harness.

### Styles, shapes and motion

- **Fifteen more styles** (30 in all before the four looks, in `STYLES` after the shatter, so the old numbers stand): feedback trails (the
  last picture dragged toward the lens's centre), liquid warp, pixel melt (blocks dripping down their columns),
  ascii (the scene as a grid of atlas characters), scanline tear, voronoi glass (a window of irregular panes that plays the music, there too), neon edge, infrared,
  tunnel zoom, echo copies, mosaic (its tiles play the music: [web-voidgarden-lenses.md](web-voidgarden-lenses.md)), ripple, emboss, duotone and swirl. All sit in the composite's one slot loop; a
  style is a branch on a uniform, and every branch is in the composite's graph whether picked or not.
- **Five more shapes** (14): a spiral (below), a five-point star, diagonal bars, concentric rings and a letterbox (the
  bars of the top and the bottom edge, the thin sizes of the side strips). `shapeSdf` and the shader write each twice.
- **The spiral bends as it turns.** An arm at the distance `len` points where the centre pointed a moment before,
  the longer ago the farther out: `angle(len, ph) = turn(ph - lag len / pitch)`, `turn` a sum of two sines
  (`shapeSdf`, the shader twin). The centre speeds up, slows and reverses (every 5 to 7 s), and each reversal
  travels out along the arms: an S, then the other winding, so a use of 8 bars or more shows one. The use's seed
  (`spiralOf`) gives 1 to 6 arms, the first direction, an arm width, how closely the arms wind (at most 1.3
  arm periods a pitch) and the turn's speed. The distance is taken over the gradient of the arm's phase and
  its width, so an arm keeps its width and a clean edge while it bends, tapering into a solid hub at the
  centre. The lens's own steady rotation is off for this shape.
- **Up to three at once.** `lensCount` (pure) gives a section's most: a calm section (intro, break) one, a build one
  or two, a drop two or three (three for a dense loud track), drawn from the seed at the section's entry; slot 1 is
  the director's lens, slots 2 and 3 (`lens.slots`, two records written in place) start and stop on bars of their
  own (`pickExtraLens`: a style no other slot shows, never the ring, the sphere or the full frame, never the
  pure Ikeda), so the black-and-white Ikeda and the barcodes stay at most half opaque together. A count that shrinks
  lets the extras out within a bar; the budget's `lenses` rung cuts them in `levelsOf` (`slotsOf` fills two
  preallocated records, no allocation per frame). Lenses come more often than before: the picks' chances rise
  (a drop always) and the rests shorten (a dense track has a lens on about 95 % of the time, was 75 %).
  `?vg-debug=lenses:<n>` keeps n on at once (`lens.want`), the first one too.
- **Lens motion** (`createMotion`, `seedMotion`, `stepMotion`, pure and seeded per pick, so per lens and song): the
  size bounces on the beat (`kick`, 10 to 30 %), the drift's and the turn's phases run faster with the energy
  (up to 3 to 7 times at full energy), and a `vj-accent` hops the centre (golden-angle directions), kicks the spin
  and bursts the size, dying away in a few tenths of a second. The motion level is the VJ's `level`: Calm draws
  no lens at all, Still adds no motion (the slow drift stays). A lens on the sphere keeps its place and
  takes the size, the turn and the bounce only.

### The cover lens

The track's cover seen through the moving lens now and then. It is the live VJ's alone: the seeded `pickLens`
never returns it (it is no `STYLES` entry), so `frame(seed, t)` and the stills never show it.

- **The copy.** `decodeImage` (scene-wire.js) draws the cover into its 32x32 palette canvas and keeps a second
  canvas of it at `coverSize` (long side at most 512 px, never enlarged). `ctx.coverTexture` is a `CanvasTexture` of
  that copy (no colour-space change, mirrored past its edge), or null for no cover, a grey cover (`fromCover` null),
  a failed load or no copy. A texture is let go when the cover changes or the scene unmounts.
- **The offer.** The conductor pushes `vj-cover-lens { effect, bars }` on a downbeat when `input.cover` is true, at Full
  (never Calm or Still), outside a build with no moment, warp, journey or drift on, at most once
  every 120 s (`COVER_GAP_S`), by a seeded chance that rises with the music's density; the effect is the freshest of
  the six effects through the VJ's memory (duotone, halftone, tiles, tint, kaleido, reflect: [web-voidgarden-cover.md](web-voidgarden-cover.md)),
  held 2 to 4 bars (4 to 8 for tint and reflect). It draws from a stream of its own, so no other pick moves.
- **The pass** (layers/cover-lens.js, tsl/cover-lens.js). `createCoverLens` (pure) takes the offer and waits up to 8 bars
  for slot 1's lens (`ctx.lensState`) to give a shape (`lensUsable`: on, mostly faded in, not full, strips or letterbox), then follows that lens's place, size and turn, counts its bars on beat events, and ends with the lens.
  A quad drawn over the post chain's finished picture (the layer wraps `ctx.render`), alpha by the shape's mask
  (circle, hexagon, ring, triangle, band as `shapeSdf` writes them, the seven forms by the lens's own outline; spiral, diagonal and concentric take a circle). It exists
  from the offer until the cover has faded out, so nothing of it is in the composite. Duotone maps the cover's light
  onto the palette's pair, halftone draws a turned grid of dots in the cover's colours sized by its light, tiles cut the
  cover in 5x5 squares that trade places along rows and columns on every beat. Screen y is down: the maths works in
  heights with y up, the cover is sampled upright.
- **Forcing.** `?vg-debug=cover-lens:<duotone|halftone|tiles|tint|kaleido|reflect>` keeps it on (its own drifting circle when slot 1 has no
  lens), on live frames only.

## Objects

**Objects.** `layers/objects.js` draws things in the world that come and go at the music's moments, and
`layers/objects-plan.js` is the pure part (`createObjectPlan`: the same seed, events and inputs give
the same numbers, no clock and no randomness but the seeded hashes, nothing allocated in a step). A
seed picks two or three of five categories for its world: space (moon, a ringed planet, a star field, a
black hole, a comet), fire (a bank fire, a smoke column, rising embers), flyers (lanterns, a flock,
kites, jellyfish), abstract art (a Lissajous ribbon, a mobile, a sine sculpture) and two nods of its
own (a neon light-trail bike, a see-through mainframe tower with scrolling text). An object starts at a
section's change or, with a seeded roll, on a bar's downbeat (the section weights the categories: the
sky in a break, the fire, the bike and the dance in a drop); at most three live at once and a kind rests
26 s between two of its own, so the starts of a song are the music's and never a fixed number of bars
apart. Objects on the ground and in the flight line are placed 150 to 200 units ahead, past the haze,
and are over half their brightness for four seconds or more at the flight's fastest, fading in out of the
haze and going before the camera; the space kinds are at a fixed sky distance (their depth follows the
camera, their place across the world stays) so they read as far away, and the moon is not started
while the sky's own night moon is up. The bike starts just behind the camera and races the same way as
the flight, a little faster, overtaking along the bank seen from the side with its trail streaming back.
Four small instanced draws carry it all: shaded discs (the moon and the planet with a lit face and a
terminator from the light's direction turned toward the sun, a hard edge, normal-blended and writing
depth, so a body hides the far half of a ring and the back of a black hole's disc), additive round
sprites (everything made of light; a hue of 4 to 5 is a warm fire colour whatever the cover), soft grey
normal-blended puffs of the fog's colour (the smoke covers), and the tower's text (quads over the
marks layer's glyph atlas, shared: four columns by eight lines on two panes going up a line at a time,
a fifth of the places blank, inside a faint box of dense edge dots). The black hole is a true black
shadow disc plus a lens: the layer projects its place and radius to the screen (`ctx.lensHole`) and the
post chain's composite pulls the picture in around it (a point at radius rho shows what lies r^2 / rho
nearer the hole, falling away by five radii), apart from the one-lens director. Every object reads the
beat's pulse (it starts on a beat event and is gone a beat later: nothing pumps in silence, pause, mute or Still) and the
loudness for its scale, light and motion. A phone sheds the layer as a whole at its effects
rung (`budget.grit`; the song's place in the plan is kept), and its lights thin with the particles' rung
(`budget.q`). `?vg-debug=obj:<name>` (a kind's name, for example `obj:blackhole`) keeps one in view and
starts it again when it ends; `noobjects` turns the layer off. `node/voidgarden-objects.mjs` proves each
rule.

### Fire and flyers

`layers/objects/fire.js` and `flyers.js` draw nine new kinds with the plan's light sprites (and a few smoke puffs),
all `READY`, each a function of its start, its age and the beat's pulse (a step allocates nothing; the counts follow
the budget's share `qs`). In Calm every one moves at about half speed (the sparks of a burst fly at half speed, the torches' flames and the
birds at half time) and the rockets launch half as often. Beat-driven things roll on the beat events of the frame
(`frame.events`), never on the director's free-running phase: nothing launches or changes shape in silence, on a pause
or when muted. Still (`u.light` 0) starts nothing new; a still is not frozen time (it draws once a
second at half time), it shows the burst a firework starts with.

- **Fire.** `fireworks`: rockets climb and burst in the sky above the bank, on a seeded roll of each beat event,
  only into a burst slot that is over (five at most, so no burst pops out); one burst is open when the kind starts;
  each a sphere, a ring facing the camera or a slow golden willow. `fountains`: one or two jets of sparks on ballistic arcs, thrown higher
  by the loudness and the beat. `geysers`: a vent that glows and erupts for a few seconds on a seeded period, a
  column of lava with blobs on arcs and a little smoke. `torches`: two or three poles with flames that flicker and
  flare on the beat.
- **Flyers.** `flock` is now drawn here (`TAKES`): a V of birds circling, each a body, a head and three lights a wing
  with a stroke that travels out to the tips (the plan writes the old balls no more). `drones`: a swarm of 44 lights that hangs in the sky (the plan keeps it at a sky depth of 150 u, its centre 0.17 of that
  over the camera, so its lowest drone is over 8 degrees up, never near the ground), each drone its own blinking light flying in from a
  scattered band to a shape (two rings, a star, a heart, a wave, a turning sphere, a spiral) and on to the next at a seeded beat
  event (four to eight beats later, never a fixed bar count); the digit of the beat count in lit pixels is only now and then
  (`DIGIT_CHANCE` 0.12 of the changes, never first or twice running) and held one bar (`HOLD_DIGIT` 4 beats); it holds one without beats),
  staggered so they stream. `fireflies`: a swarm blinking each on its own period. `mantas`: one or two rays gliding
  under a slow turn, wings flapping from the root to the tips (underwater prefers them). `paperplanes`: three planes
  crossing the world on a bank, a moving kind. `balloons`: one or two hot-air balloons of coloured gores rising
  slowly, the burner flaring on the beat.
- **Cost.** At most about 100 lights a kind; the whole kind stays inside the plan's `OBJECTS.lights`. The drawing
  adds no shader or pass (the existing light sprites), so the probe frame does not change at rest.
  `node/voidgarden-objects-fire-flyers.mjs` proves each rule.

### Art and the light show

Nine kinds, all additive lights, drawn by `layers/objects/art.js` and `lightshow.js` and all `READY`. Each group
runs on its own clock that goes at the motion level (`frame.u.light`: Full 1, Calm half, Still stopped, so a Still object is a held pose). The beat pump is `layers/objects/pump.js`: a beat EVENT in
`frame.events` sets the kick to 1 and it decays by itself (`KICK_RATE`), mixed with the live bass and scaled by the
motion level, so nothing pumps or flashes in silence, pause or mute (the plan's `react.pulse` is not read). Nothing in a step makes an object, array or closure (the node case reads every helper's source for it), a
count follows the particles' rung (`out.cnt`), and the peaks at full bins and a beat are the LED wall 176 lights,
polyhedra 146, speakers 102, gyroscope 79, lasers 151, searchlights 93 (up to about 180 of the table's 768; the
worst three of every kind with the cue fan reach 669, held to 0.9 of the table).
- **Art.** Gyroscope: three nested rings turning about different axes, pushed out by the beat. Monolith: a slab
  (1 : 4 : 9) outlined in light with a band rising its face. Polyhedra: a tetra-, cube, octa- or icosahedron (from
  the seed) with a second solid turning against it, edges lit and breathing with the beat. Dancers: three
  ribbons of fading light, each a head tracing a loop. Speakers: two stacks of three cabinets whose woofers
  (rings) and cabinets pump with the bass. The drawings are `GROW` times their unit size (about 2.2 to 2.4), sized
  from stills at the default camera 150 to 90 units off.
- **Light show.** Lasers: five beams fan from one point on the far horizon, 80 u long with 30 sprites each,
  sweeping and flashing on the beat; a sprite is never smaller than the spacing between sprites (so a thinned beam
  stays a solid line, like the crowd lasers'); the same fan plays unstarted, from the horizon ahead of the camera,
  while the light rig's `laser` cue runs (`lightCueOf(ctx)`, its amount the fan's light; its sweep is seeded by the
  song). Searchlights: three lamps on the bank, each a widening cone of 30 overlapping sprites sweeping the sky.
  Mirror ball: a faceted ball hung over the bank throwing spots that wheel over the land; each spot hangs one
  sprite radius over the terrain (`groundOf` plus `SPOT_LIFT`), so the camera-facing disc does not sink into the
  land. LED wall: 16 columns facing the camera, each lit to the level of its share of the spectrum's 64 bins
  (`frame.live.bins`; a slow wave without them); the columns ease toward the bins at the motion level (Calm half)
  and hold at Still.
- `node/voidgarden-objects-art-light.mjs` proves each rule (no pump without beat events, the beams' spacing, the
  spots' lift, the wall's hold and ease, the laser cue and its seed, Calm and Still, the budget, no allocation in
  any helper, each escape shown red).

### Land objects: crystals, chimneys and beams (0.46.0)

- **How often** (`themes/voidgarden/crystals.js`): about one visit in three has crystals, from one source; the cave's banks always.
- **Crystals** (`layers/beacons.js` pillars, shading in `tsl/crystal.js`). A pillar cluster takes one of three forms from its
  seed, weights .35 / .40 / .25: a cluster of 2 or 3 large crystals, one tall spire, or 3 or 4 floating shards (the shards only
  where the sky is open: ground, mirror and sky worlds; else the other two share it). Where the visit's crystals are not the
  pillars', and on crystal land and in crystal groves, the pillars are stone, whole from the start. `crystalShade(ctx, opts)` shades
  a facet: the view ray bent through the glass (a different index per colour channel) reads the sky and fog, a fresnel sky
  reflection and the sun's glint sit on top, and a hash of the facet's normal decides which facets glint. A crystal grows as the
  camera closes in, inside the view (`growthOf`: nothing past 110 units, whole inside 40), so it needs no clock; only its size
  grows, its lamp and its beam stand from the far fog on. The facets glint only on hat events (`glintStep`: nothing in silence,
  pause or mute, none at Still, half in Calm), the body swells on the kick as before. With the budget's `wfx` the body wears
  the glass variant (both variants are kept; the one not worn is compiled ahead once, so a flip swaps materials only): the frame copy (drawn after the opaque scene) read at a screen offset bent by the facet's view-space normal
  (`crystalBend`, `opts.seen`); without it the refraction reads the sky's colour along the bent ray. The fine bands fade where a
  pixel cannot resolve them (`crystalDetail`), and `opts.axis` lets a crystal that is not upright run them along its own axis.
- **Chimneys** are the masts (kind 1): a shaft of one of three silhouettes (slim, stacked, twisted) with four lamps at uneven
  heights (`chimneyLamps`: gaps of 1 + .5 cos, never even). The lamps light from the bottom up as the bass rises and go out from
  the top down as it falls (`climbLevel`), on the shaft and as sprites; a plume over the top stands as high as the bass. Every
  other hit's sparks leave the top of the nearest chimney in the view cone and within 100 units (`chimneyTopOf`), else the hero's. The towers' four lamps
  use the same uneven heights.
- **Beams in haze.** A beacon beam is a bell of light plus a soft halo whose width opens along the beam and grows with the
  air's thickness (`hazeOf`: the sky's fog density and mist and the composite haze's density times its level, never the frame's
  `u.haze` status cue), at least 1.5 pixels wide, with dust drifting through it; the lightshow's lasers and
  searchlights open their sprite chains into a cone the same way. The rig's laser cue keeps its timing (`PLAY.laser`, `FAN`).
- Words: `crystalform:<cluster|spire|shards>` and `chimney:<slim|stacked|twisted>` (each keeps its kind of beacon on).
  `node/voidgarden-beacons.mjs` and `voidgarden_beacons.py` prove the forms, the glints, the lamps and the halo.

### Film moods

`layers/objects/film.js` draws the film group; the bike and the tower are kinds of the plan that this module draws
(its `TAKES`: the plan writes nothing for them), the car and the TV sets are new and `READY`. Original designs; Tron, the
1995 hacker film's glass and a retro-synth video are mood words only.

- **Bike.** A light silhouette (two wheels, frame, rider, headlight; scale 3.4) and a **light wall**: a strip of 40
  vertical quads (`wallStrip`, `wallIndex`) 4.5 units high laid along the path it rode, 3.4 s long. Foot and top of a
  station share x and z and neighbouring quads share their edge vertices, so the wall is continuous, thin and solid,
  fading by age to nothing at the far end. It is made of panes (`WALL.pane`), each in one of the scene's three colours, with a height and a band of
  the spectrum of its own, whose level the light in it stands at; three strands of light (bass, mid, high) run through all of them, a flash runs
  back from the bike on every beat (`WALL.flash`), the top edge is bright, and the wall lights the ground beside it (`WALL.spill`). The path weaves across the
  view (7 units each side of a line beside the bank, a wave 64 long) so the camera sees the sheet's face, not its
  edge. The wall stands: its shape does not follow the beat, the loudness or the Motion level, only its first
  15 % behind the bike rises with the beat and the level. Two meshes (the wall, its light on the ground) whose vertices are rewritten each step.
- **Tower.** A four-faced glass tower: each face 3 or 4 columns of terminal screens by 5 to 9 lines (`towerLayout`,
  per seed), under a flat clear glass top (one pane, a faint tint and a thin lit edge: the sky shows through it). Each screen is a glass panel (faint fill, bright frame, scan lines) with 5 characters by 3 lines of text from the marks
  layer's atlas (`CHARS`, shared texture); a screen goes up a line at a time at its own speed (`streamSpeed`) and a
  fifth of the places are blank (`screenCell`, a pure hash of the seed). One instanced quad draw for the panels and
  one for the characters; the cells are written only when a line moves. A `vj-title` while the tower shows writes the
  track's title (`titleGlyphs`) across the middle row of the front face through the plan's glyph table for 4 to 6 s (never at Still);
  while a tower is up the marks layer's own title form stands down (`ctx.towerTitle`), so the title shows once.
- **Car.** A retro wedge seen from behind (scale 2, a tall cabin; outline of lights, a tail-light bar that pulses
  with the beat, glow under it) driving along a neon road of two chasing edge lines and a dashed middle, whose heights are sampled once.
- **TV sets.** Four sets floating over the bank. Each screen shows a small copy of the held frame: the module asks
  the post chain for a copy (`ctx.held.want`, answered inside the chain's render as `ctx.held.got`) at the start and
  every 3 s, never while the VJ's drift, moment, hit or warp holds `held[0]`, and once only at Still; a request the
  chain did not answer in its own frame is withdrawn. Nothing is drawn until a copy exists (`capture()` is false
  before the chain's first draw) or without held targets. The materials are made at the first update, drawn with
  count 0. A screen takes nine taps of the copy, which has no mip levels.
- **Calm and Still.** Calm halves the streams, the bob, the car's speed, the road's chase and the TVs' flicker; Still
  stops them (the TVs keep their picture).
  `?vg-debug=obj:bike`, `obj:tower`, `obj:car`, `obj:tvs`. Proofs: `node/voidgarden-objects-film.mjs`,
  `voidgarden_film.py`.

### Space objects and physics

Six new kinds, all `READY`, drawn by `layers/objects/space.js` (the module), with its pure numbers in
`space-physics.js` and its faces in `space-draw.js` and `tsl/blackhole.js`; the module also draws the old comet,
planet and black hole (`TAKES`), so the plan writes nothing for them. The group keeps two lag clocks that run at
the rig's light level: at Still (level 0) every age stops and every kind keeps its frozen pose
(bodies drawn, the eclipse's `u.dim` kept, no new meteor streak, the beat's pulse ignored); at Calm the slow
motions (spins, drift, the disk's swirl) go at half speed without a jump when Calm toggles, the dimming is
halved and the meteors thinned.

- **Asteroids, station, meteors, comet** are round lights (counts follow the particles' rung). The asteroid belt
  tumbles, each rock glinting as it turns; the station is a wheel about a hub with windows, solar wings and a
  strobe on the beat; a meteor shower leaves a radiant, each meteor lighting, shrinking and cooling to red as it
  burns up (`meteorOf`). The comet's ion tail is straight away from the sun (`tailPoint`, the world's sun
  direction) and its dust tail is wide, warm and bent against its motion.
- **Planets** (`planet`, `ringed`) are one quad each with a procedural face: a real terminator, a rim and glow of
  atmosphere on the lit side, bands, and a ring that shadows the planet and is shadowed by it (`ringShadow` is the
  maths the face does).
- **Annular eclipse** (`eclipse`): the moon crosses the sun on a straight path and rests near its centre, a ring
  of fire round it; `coverage` is the overlap of the two discs and `u.dim` follows it (about half the day at the
  ring). Baily's beads: the lunar limb is rough only while the sliver is narrower than 0.06 sun radii
  (`beadsLevel`, the contact window), so the ring breaks into beads at the contacts and nowhere else. The
  corona's streamers show only at totality, behind the moon.
- **Black hole** (`blackhole`, and the end of `eclipsehole`): its own camera-facing quad, up to two, drawn only while a
  hole shows. A pixel's ray depends on its impact parameter only, so nothing integrates per pixel: `buildTable`
  integrates the rays once on the CPU (u = 1/r over the angle, u'' = -u + 1.5 u^2, 96 steps, the same as
  `traceRay`) into a 256 x 97 half-float texture (u and du/dpsi by impact parameter and angle) and a 256-texel
  row (the angle a ray leaves at, captured or not). A pixel reads the row, then the table where its ray crosses
  the disk's plane (the angles are analytic: psi = pi - atan(sin i, e_y cos i) + n pi, three of them) and shades
  those crossings. Rays that fall in are the shadow (radius 1.5 sqrt 3 rs), the others cross the disk (the far
  side arches over and under the shadow, the photon ring's thin images come from the same rays), carry the
  Doppler and gravity shift (`dopplerGain`, the approaching side brighter and bluer) and leave toward a
  background of stars that the same bend smears into arcs. The post chain's `hole` uniform keeps the sky:
  `holeRemap` (the point-mass lens) replaces the old pull in the composite through one marked line, with
  `deflection` the weak-field series of the exact bend, 2 rs/b + 15 pi/16 (rs/b)^2 + 16/3 (rs/b)^3 (within 5 %
  of the exact quadrature from 6 rs out; the plain 2 rs/b is 30 % low at 5 rs and only the far limit). It
  pulls the sky beyond the quad (16 rs, blended to 24), so the disk and the stars are lensed once, by the quad.
- **Eclipse to black hole** (`eclipsehole`, `?vg-debug=obj:eclipsehole`, 54 s then a fade): `sequenceOf` runs
  approach, annular, total, hold (the dark disc and its corona), morph (the corona collapses, the disk and the
  lensing grow) and the hole, the moon's black disc and the hole's shadow being one size. It is a rare special
  of the `object` swap (`RARE.object`): the plan never starts it on its own (one marked line in
  `candidatesOf`), the conductor takes it only on a big drop, once the 30 min rare gap and its roll allow
  (remembered 2 h); started by the swap it plays once at 1.6x so the morph lands in the drop, a forced one
  keeps its 54 s and repeats. The sky bodies (eclipses, the ringed giant) sit at heights 38 to 52, so the
  corona and the hole's arches fit the default camera, and while an eclipse shows the sky's own sun disc
  fades (`env.sunDisc`, one marked sky line): there is never a second sun.
- **One eclipse in a sky**: the sky's own eclipse mood (dark disc and corona at the sun) and its red
  blood moon are bodies of their own, so the plan does not start the eclipse kinds while the eclipse mood shows
  (`input.eclUp`, `env.ecl` over 0.5) nor the moon kind while the blood moon or the moon mood shows (`input.moonUp`):
  a kind waits, a `vj-swap` of it is left alone, as for the moon.
- **Worlds and kinds**: `KIND_WORLDS` (objects-plan.js, one table) lists the worlds a kind may show in; the
  kinds that stand on the ground (the fire group, torches, fountains, geysers, speaker stacks, the LED wall, mirror
  ball, dancers, monolith, tvs, bike, car, tower) are never picked in space, the sky world or under water, and
  fireworks not under water, by `candidatesOf` and by the conductor's object swap (`kindFitsWorld`). Proof:
  `node/voidgarden-world-kinds.mjs`.
- Numbers and phases are proved by `node/voidgarden-space.mjs`; the browser check voidgarden_space draws every phase on both tiers.

## Rock spires
- **One instanced mesh, three forms** (`layers/flora.js`): a spire's grid is 10 rings of 8 corners (`spireShape`), and
  the vertex shader turns each corner into a needle (a stepped, kinked horn: a ledge and a kink per ring), a leaning
  slab (wide and thin, leaning out of its plane) or a broken column (an even stub); slabs and columns end in a
  slanted planar cut (rings 8 and 9), a little jagged. Each corner rolls its own crag. The form and the cover are one instance value, `look = form * 4 + cover`
  (the buffer's `snow` slot), so there is no pipeline per form.
- **Rock in the fragment shader**: the stone's two tones by the spire's tint, strata (bands that wander with height),
  cracks (vertical joints along the face plus bedding cracks on the strata's crests, a pixel wide, gone past 140
  units), moss (the world's foliage colour) or frost (the ground's snow albedo) on the faces turned up (a capped
  dusting on the steep ones), on a smooth normal bumped by the rock's grain, and haze pooling at the foot.
- **Which world gets which** (`flora-kinds.js` `SPIRE_ARCH`, `spireOf`): needles on canyon, gorge, spire forest,
  fjord and needle range; slabs on mesas, tablelands, badlands and highland woods; columns on the wet and coastal
  worlds (valley, delta, archipelago, coast, twin rivers, lake district, sea cliffs). Frost on fjord, needle range
  and ice shelves; bare rock on canyon, mesas, tablelands, badlands, dunes, lava, salt and craters; moss elsewhere,
  and a seed's low snow line (under 14) frosts a mossy world. A column site grows a cluster of three to five pieces
  of their own size, turn and tint (the cap `SPIRE_MAX` of 676 holds).
- **Crystal grove** (tree kind 5, `flora:crystal`): shaded by 4.3's `tsl/crystal.js` `crystalShade`, the plain variant (the sky
  along the bent ray, no frame copy, so an opaque mesh), tinted by a mix of the palette's two lights per tree. Glints only
  on hat events (`glintStep`, none in silence, pause or mute, none at Still).
- Words: `spire:needles|slabs|columns` force a form and `spire:bare|moss|frost` a cover, both at once if asked.
  Proof: `node/voidgarden-flora.mjs`, and voidgarden_flora draws each word on both tiers.
