<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the centre piece

What hangs over the river at the middle of the scene is a kind the theme picks per section: today's hero (fourteen
forms and the sculpture) is the kind `sphere`; four more are named (`bars`, `ribbon`, `monolith`, `landbars`). The
theme's page is [web-voidgarden.md](web-voidgarden.md); the hero's own life and instrument are in its "Hero" part.
This page is the seam: how a kind is picked, hosted, swapped and published, and what reads the published record.

## The files

| File | Owns |
| --- | --- |
| `layers/centre.js` | pure: the kind names, the pick, `HERO_FIELDS` and the record, the VJ's cue |
| `layers/centre-host.js` | the layer (still named `hero` in `layers.js`): hosts the kind on show, swaps, warms, publishes `ctx.hero` |
| `layers/hero.js` | the kind `sphere` (`sphereKind(ctx)`) and everything the hero was: forms, life, instrument, state |
| `layers/centre/<kind>.js` | one file per further kind (`bars.js`, `landbars.js`; a kind that has no module draws the sphere, see below) |
| `vj/conductor.js` | `centreStep`: the warm-up cue and the swap under a flash (marked hook lines) |
| `debug.js` | the word `centre:<name>`; `layers.js` takes it as the `centre` option and hands it on as `ctx.centreWord` |

## The pick

`pickCentre(seed, section, world, last)` is pure. About half the picks are `sphere` (`SPHERE_SHARE` 0.5, read off one
seeded draw per pick). The other half chooses among `bars`, `ribbon`, `monolith` and `landbars`, never `last` (so an
alternative never follows itself) and never `landbars` in a world with no land under the flight line (`NO_LAND`: sky,
space, underwater, tunnel).

`centreAt(seed, sections, world)` is the pick of section number `sections` (the director's count, `director.sections`)
along the chain of picks from section 0, each given the one before as `last`. Every reader of the same seed, count and
world sees the same name, in whatever order sections are asked, and the cue can ask for the next section's pick a bar
before it comes. Chains are cached per seed and world (64 at most). A world change reads the chain of the new world; the
build that follows shows its pick at once.

A still (`frame(seed, t)`, a probe frame, `dt` 0) shows the pick of the director's section count at once. `frame(seed, t)`
builds a fresh director, so it always shows section 0's pick; nothing live (the VJ's ask, a flash, a warm) reaches `want`.

## The kind contract

```
{ name, group, object, build(ctx, seed), update(ctx, frame), dispose(ctx), record(out), free?() }
```

`build` runs when the kind is picked (or warmed); `update` runs each frame the kind is on show; `dispose` frees what
`build` made, leaving alone what `free()` frees (render targets and textures made outside its materials; the host calls
`free` once a warm's compile has settled); `record(out)` writes the `ctx.hero` record (below) after an update. The host owns one record and hands it
to every consumer, so nothing is made per frame; a kind writes into it and never replaces it. A kind adds its own
object as `kind.object` (the host adds and removes it) and registers itself by replacing its `null` in
`FACTORIES` (`layers/centre-host.js`). The sphere is built with the layer and only hidden while another kind shows
(its compute passes stop). A name with no module draws the sphere under its own name (`centre.shown` is `bars`,
`centre.active` is `sphere`) and logs once, `voidgarden: centre <name> has no module yet, drawing the sphere`.

`layer.centre` is the handle the checks and the VJ's events use: `shown`, `want`, `active`, `warm`
(`{ name, ready }` or null), `swap(name)` and `prepare(name)`.

## What reads `ctx.hero`

Every reader of the record, with the fields it reads. `HERO_FIELDS` (`t`, `sdt`, `at`, `pos`, `hs`, `form`, `swarm`,
`kick`, `lift`, `px`, `foc`) is what every kind's `record(out)` fills; the node check lists the readers and fails when
a new one appears or when a field read is not in the record.

| Reader | Reads | For |
| --- | --- | --- |
| `layers/beacons.js` | `at` (`x`, `y`, `z`, `size`) | where the sparks leave from, and their size |
| `layers/river.js` | `at` (via `river-pulse.js`: `x`, `y`, `z`) | the pulse's origin over the water |
| `layers/land.js` | `pos` | the hero's light on the land (its place; the strength comes from the loudness) |
| `layers/post.js` | `at` (`x`, `y`, `z`, `size`) | the lens ring's place on screen and its radius |
| `layers/particles.js` | `t`, `sdt`, `swarm`, `kick`, `lift`, `pos`, `hs`, `px` | the swarm: its weight, its step, where it flies and how big |
| `scene-wire.js` (the bullet moment) | `hs`, `pos` | the point a bullet circles (`vj/timewarp.js`) |
| `scene-wire.js` `heroAt` (the driver, for the checks) | none: the layer's `probe()` | the sphere's scope place; while another kind shows it is the hidden sphere's, not that kind's |

Three things for the lanes that add kinds (flagged for the builder check on `ctx.hero`):

- **The swarm needs more than `at`, `pos` and `size`.** `particles.js` reads `swarm` (the swarm's weight: 0 draws none),
  `kick`, `lift`, `px`, `hs`, `t` and `sdt`. The host resets the record to its defaults in place (`resetHeroRecord`) whenever the kind on
  show changes, so a kind with no swarm has `swarm` 0 and the others are finite defaults, never the last kind's; a kind that wants a swarm round it feeds the sphere's numbers. `hs` is the size the swarm's
  shell and the hero's light read; the sphere's is its drawn size (`size` times its body), another kind's is its radius.
  The node check runs a kind that writes only `t`, `sdt`, `at`, `pos` and `hs` through every reader.
- **The camera's framing and the shots do not read the record.** `motion.js` finds the hero's place for itself
  (23 units down the flight line, at the hero's usual height over the ground) for the swing's pivot, the vertigo's
  dolly and the shots that look back at it. A kind that sits elsewhere than that spot is framed as if it were at the
  spot; a kind's `at` and `pos` should be the spot (builder check answer 7) or the shots orbit nothing.
- **`px` and `foc`** are the sphere's sprite and focus numbers (pixel scale, focal length in pixels); nothing but the
  swarm reads `px`, nothing reads `foc`.

`layers.js` clears `ctx.hero` at each build (a new world starts with no hero placed) and the host sets it again in the
first update.

## The swap

The VJ swaps on a downbeat behind a flash. Each step the conductor's `centreStep` runs the cue (`createCentreCue`):

- On a downbeat with no swap to make, it names the kind the **next** section shows (`centreAt(seed, sections + 1)`), if
  that is not the sphere: a `vj-centre-warm { name }` event (so a warm starts from the downbeat after the last swap, a
  section ahead, not a bar); `name` null lets go of a warm that no longer applies. The
  host builds that kind into a scratch scene and compiles it there (`ctx.gpu.compile`), so the swap only moves the
  object. A warm for the kind on show or for a name with no module builds nothing; a warm for the sphere builds nothing
  (`prepare('sphere')` makes no scratch scene); only the first hide of a sphere that has not drawn builds its twin of
  parts (below), and nothing is built while it shows.
- On the first downbeat after the section changed (`want` differs from what the cue last asked for), it asks for the
  swap. With motion (not silent, not Still, no gap), no forced word and nothing else covering, it starts a white hit
  (`HIT_SPEC.white`, no token spent) and sends `vj-centre { name }` at the hit's peak, a few hundredths of a second
  later. Under a warp, a journey or another hit it sends it at once (that cover hides the swap); with no motion it sends
  it at once with no flash (Still is a quiet pop, never a missing swap).
- A world change (and a new seed) resyncs without a swap: the build that follows the change already shows the pick.
- `?vg-debug=centre:<name>` silences the cue (`input.centre`).

The host takes `vj-centre` as `swap(name)`. With no VJ answering (a frame without events, the VJ off), a pick that
differs from the kind on show is taken on the second bar change after it moved (`floor(beat / 4)`; the VJ's ask comes on
the first, so a swap is never made before its flash peaks), under no flash. The flash draws from a stream of its own, so a
swap moves no other VJ pick. A frame that resets (the first after a build, `dt` 0) shows the pick at once.

**Warm-up is a scratch twin** (as the worlds' `prepare`). The kind is built on a stage context (`stageFor`: its own scene,
`world`, `terrain` and `land` objects layered over the live ones), so a hook it sets on `ctx.land` or `ctx.world` (the
land-as-bars kind's `ctx.land.bars`) or an object it adds to the scene never reaches the live scene early; it is compiled
there. **Showing it takes the twin itself** (a made-ahead take builds no centre node and no land node): its object leaves the
stage scene for the layer, its stage hands every property back to the live context, and the kind's optional `adopt(ctx)` puts
on the live context what the stage kept apart (landbars wires the live land with its spare set; monolith picks its variant for
the atmosphere then on show). three keys a node build by the material, and by the object for a mesh drawn by count, so a fresh
instance of the same kind would build its graphs again at the take whatever was compiled; a kind with no twin is built fresh
on the live context (a cold take still builds). A kind sets a hook by assignment on the context it is given
(`ctx.land.bars = ...`), never through a method call that reaches the live object, since the stage's `land` and `world` are
layered copies; a hook set that way stays on the stage, so such a kind sets it again live in `adopt`. The VJ's ask and the next
world's pick each have a slot, so neither drops the other, and a retired twin frees only what its `dispose` asked for
while it was held (what it shares with the live instance stays). A world jump does the same: `layers.prepare(kind, seed)` also builds the pick the next world will show
(`prepareWorld`), `build` keeps a twin built for the same seed, and the first update takes it when the pick is that kind.
The pick is the one of the section the switch lands in: with a VJ, a world prepared while the VJ's own part is `build` (or
a drop is pending) is made for the next section, and one prepared while a warp or journey is under way is made for the
section on show; a change of the section it lands in while a world waits makes its twin again for the new pick. The build hold
(`layers.waiting`) also waits while that twin compiles, so the switch frame builds no centre cold. A twin taken before its
compile settled holds its resources (a monolith's frame copy too) from the take, and one left first keeps them, until that compile ends. A forced `centre:<kind>` prepares that kind.

**The sphere comes back warm.** The sphere is the hero itself, so it has no twin of its own; its pipelines exist once it has drawn,
and they stay while another kind hides it (the render objects' keys read nothing of the world: no fog, environment or lights
in the scene). So the cold path is a sphere that never drew before another kind took the centre, whether it comes back with
the next world or under the VJ's swap in the same world. The first time another kind takes the centre from a sphere that has
not drawn (`drawn` false), the host makes a twin of its parts once until it has drawn: a clone of each mesh, line, points
and sprite, sharing the live geometry and material and visible, on a stage scene (a compile skips what is hidden, and the
hero's state hides its parts), compiled with `ctx.gpu.compile` like every twin. The clones stay until a live part has drawn
(or the sphere is not on show any more) plus the usual few updates, so the programs are held in the renderer's cache when
the live parts first draw; `free()` then lets their render objects go. Once a part has drawn, `drawn` is set and no later
prepare, swap or world take warms the sphere again. The sprites of the EQ and sculpture modes are cloned too, but a sprite
clone loses its `count`, and the modes' compute passes (`hero.js` runs them from its own update) are not compiled; a
follow-up could copy `count` and compile the two passes.

**Leaving and entering.** Swapping away removes the kind's object and calls its `dispose` and `free` at once; the sphere
is built fresh when it comes back (no glide from its old eased state) and the record is reset. Entering builds the kind when
it is picked. A **twin that is retired** (let go, or the second one for a kind that two slots held) has its module disposed
at once; only its geometries, materials and their textures keep `dispose` turned off, and the kind's `free()` waits, until the
compile that reads them has settled. A taken twin is not retired: it is the live instance, and leaving frees it like any.

A world change builds the layer anew (`layers.build`), which frees the kind on show and shows the new pick at once.

## The bars ring (`layers/centre/bars.js`)

64 spectrum bars stand in a circle (radius 5) on the flight line, 23 units ahead of the camera's anchor where the hero would
hang, over the highest of eight floor samples under the ring (the world's own `floorAt` where it has one, else the ground; a tube: on the axis). One `InstancedMesh`, one draw: each bar's
height is its spectrum bin read in the vertex stage (`ctx.audio.spectrum`, the bins mirrored round the ring so the lows stand at
the far side), so the heights follow the feed, and in a still the scope fixture's, with nothing written per frame but the ring's
place and turn. The ring turns at `0.1` rad/s times the motion level (`frame.u.light`: Still holds it, Calm halves it), from a
seeded start. At Calm, Still and reduced motion the heights and the glow are scaled by 0.6 (`motionAmp`, the rule landbars follows too); at Still the heights follow the feed, a still's scope fixture, at that scale. The colour is the palette's pair along the ring, brighter with the bin and toward the tip (kept under white so the hue shows), fogged by distance. The ring stands 23 units ahead, so the camera reaches it only through the hero shots.

The bars light the land through the light the land already has: the record's `pos` is the ring's centre, and the land's hero
light (its place, the strength from the loudness and the bass) falls on the ground inside the ring. No point lights are added.
The record: `at`/`pos` the ring's centre (the floor plus 4.5), `size` and `hs` the radius, `swarm` 0 (no swarm round it), `px` and
`foc` as the sphere's. Nothing is allocated per step.

## Land as the bars (`layers/centre/landbars.js`)

No object over the river but one line. The ring stands 23 units ahead of the camera's anchor, so the camera reaches it only
through the hero shots. The kind's vertex hook `(placed) => placed` rises the ground in 24 rings of 2.4 units (the width seeded)
by distance from the camera: the near rings follow the low bins, the far ones the high (ring 0 reads bin 0, ring 23 bin 63;
a gain toward the far end, the highs being weaker), each ring a ridge across its width, faded in from 4 to 12 units and out by
the reach (about 58 units, inside the finest ring's grid). Where the land is water the hook lifts the scope's trace instead,
along the flight (64 samples over 64 units, newest nearest, the positive half), and the kind's one line mesh (a strip of quads
along the river's course, written on the CPU from the same samples) draws it bright over that surface. Each ring's crest glows
in its band's colour (amber for the lows, magenta, teal for the highs, scaled by the bin) from a colour hook wired after the world's.

Nothing of this is in the land's own materials or the shared land shader: the vertex and colour hooks are wired into SPARE ring
materials (`ctx.land.warmBars(bars, hooks)`, `bars.make()` giving one hook pair per ring), which exist only while landbars is
made. The land's own and the world-warmed materials never take it. A spare set records the world hooks it was wired with
(`ctx.land.hooks()`; a twin built for the next world reads `hooks(true)`, the hooks of the world made ahead), and the instance on
show adopts the set matching the hooks it finds (`adoptBars`), wiring a fresh one when none matches. Adopting keeps the rings' own
materials and puts them back on leaving (`dropBars`) without wiring, so the next `applyWorld` compares against what they were
wired with; both swaps set the mesh's material at once, so a swap inside a frame never draws one freed. The wave table and the
sets are shared per audio feed and freed with the last holder (`free`); a twin's meshes use the rings' current grids
(`placeBars`). `at`/`pos` is the ground point under the hero's usual place (plus 1.5), `size` 8.

## The kind `ribbon`

`layers/centre/ribbon.js`. The live waveform as a long flat band in the air beside the flight line, from beside the camera out
to 150 units. The scope's traces (the head and its five afterglows, `scope.js`) are laid end to end down the line, the newest
nearest the camera and the older ones trailing away from it, each fading with its trace's weight and its distance; inside a
trace the first sample is the farthest, so the band reads as one run of time going away. Each trace is drawn with 64 columns
(its 256 samples averaged in fours), 384 columns of two vertices in all. The left channel lifts the band (less toward the far
end), the right one pushes it a little sideways (both times the scope's display gain); the face stands upright and rocks
slowly about its own length (a seeded start, then a spin at the Motion level: Still stops it, Calm halves it). The geometry is
built once; each frame rewrites the amplitude attribute in place (nothing is made), and the place is the mesh's own position.
The colour runs from the first palette colour toward the second with age, additive, with a thin bright core down the middle. The
stills read the scope's fixed window (`scope-fixture.js`); a silent feed is a flat band.

Place: `flight-spot.js` gives the spot the shots pivot on (23 units down the flight line from the anchor, at
`max(ground + 4.1, cam.y * 0.35 + 4.1) + 0.6`, in a tube on the axis' height; `spotAt(z, ...)` is the same at any z). The band
runs 2.3 units to a seeded side of the line, 1.6 below the spot, from the camera's own place down the line, so the camera flies
alongside and over it. Record: `at`/`pos` the band's centre line at the spot, `size` 4.3, `hs` the same, no swarm (`swarm` 0).

## The kind `monolith`

`layers/centre/monolith.js`. A tall thin glass slab (about 2 x 9 x 0.6 units, seeded proportions) standing on the flight
line at the spot, standing on the world's floor (its own `floorAt` where it has one, else the ground; a tube's hangs on the axis), sways slowly at the Motion level. Inside it the spectrum
rises as light: twelve columns, each lit from a quarter of the slab's height up to nearly all of it by its band's level (the 64
spectrum bins, on both tiers; the quarter is the idle floor that keeps the slab alive in a still, where the audio is silent), a
bright tip, a bright outline from the slab's own edges, a rim by the view angle and a warm glow at the foot. Now and then, seeded per section (`rowOf(seed, sections)`, about
a third of the sections, the director's count read at the kind's first frame), the kind is a row of three slabs across the
flight line 6.5 units apart, each lit by a third of the spectrum (low, middle, high), of seeded heights; the record is the
middle slab. A single slab hangs 23 units ahead of the camera like the sphere and is never reached. A row stands still in the
world: it is placed 43 units ahead of the camera's anchor at the kind's first frame, the middle slab on the flight line, so the
camera flies through its glass (the slab is transparent with no depth write; the opaque variant is passed in a frame), and the next
row is placed 43 units ahead once the camera is 3 units past it. The record is the middle slab, which is then off the 23-unit spot
the shots assume while the row is placed.

**With `wfx`** the glass bends the frame behind it: the material reads three's viewport texture (a copy of the framebuffer
as drawn so far, one copy a frame however many slabs there are) at the screen position bent by the face's normal and by the
place across the slab. `bendOf` is that bend in JS and the node graph repeats it: `screenUV`'s y runs down while the view's
y runs up, so the view's y is negated. **Without `wfx`** the slab is opaque tinted glass (the same light, no copy, nothing
transparent). The two are separate materials, built when first wanted: the one not worn is never compiled, and the glass
variant is the only owner of the frame copy. The variant is chosen once, at `build`, from `ctx.atmo.wfx` (the atmosphere keeps a
visit's `wfx`), so a kind built ahead and the swap that takes its place agree; the budget's `wfx` changing mid-visit changes
nothing until the next visit.

The frame copy's textures (the node's own, and one per render target it was asked about) are made outside any material, so
`free()` disposes them: the host calls it once a warm's compile has settled (or when the kind leaves), `dispose()` leaves
them alone, and a retired twin frees only its own, never the live instance's.

## The debug word

`?vg-debug=centre:<name>` (`sphere`, `bars`, `ribbon`, `monolith`, `landbars`) holds one kind for every section and
world: the pick, the VJ's swaps and warms are ignored, and a world where the kind makes no sense still shows it.
A kind with no module yet shows the sphere and says so in the log.

## What holds it

The checks are listed in [the checks page](web-voidgarden-checks.md): `node/voidgarden-centre.mjs` (the pick sim, the
word, the readers fed by every kind, the host's swap and warm with fake kinds, the cue and the conductor) and
`voidgarden_centre.py` (the sphere's stills equal the no-word stills at a sphere section, same run; determinism; a kind
without a module is the sphere; the section's pick at once; every kind at the phone budget; `a_returning_sphere_is_made_ahead`, the
sphere back with the next world, and `a_vj_return_to_the_sphere_is_made_ahead`, back under the VJ's swap in one world: no node build
and no pipeline for its parts, a cold return makes both). The merge proof against the tree before the seam is `VG_CENTRE_BASE=1`, not in the gate: the base pictures are
`scripts/web-checks/fixtures/voidgarden-centre-base.json`, hashes of a 160 x 100 readback per engine and tier, recorded
from that tree with `SMOKE_WEB=<its web dir> VG_CENTRE_RECORD=<file>`; they go stale with the next browser or the next
layer that changes stills.
