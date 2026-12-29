<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the theme

Void Garden is the page's fifth theme (`?theme=voidgarden`): a night garden drawn on the GPU that
grows with the music, dark only. It is the one theme that draws a 3D scene, so it is the one with a
frame budget, a choice of renderer and a library of its own (three.js). This page says how it is
built; [its checks](web-voidgarden-checks.md) say how it is held. What a listener sees and does is
in [the web UI guide](../usage/web-ui.md#web-ui); the contract every theme keeps is in
[web-themes.md](web-themes.md). Words such as the layers, the rig, the director, the dash, the HUD
and the panel are this page's.

The code is `bins/svolderd/web/themes/voidgarden/`. The files that matter, by what they own:

| Files | They own |
| --- | --- |
| `voidgarden.js`, `states.js`, `key-table.js` | the mount, the menu's rows and their kept choices, the keys |
| `scene-wire.js`, `gpu.js`, `tier-probe.js`, `budget.js` | the scene's loop, the renderer, the choice of tier, the frame budget |
| `features.js`, `cues.js`, `director.js`, `history.js`, `palette.js` | what the scene reads: the features, the cues, the conductor, the 18 s history, the cover's colours |
| `vj/*.js` | the live VJ over the scene (its post stages are in `tsl/*.js`) ([web-voidgarden-vj.md](web-voidgarden-vj.md)) |
| `worlds/*.js` | the worlds the scene shows one at a time: the ground and seven others, their seams ([web-voidgarden-worlds.md](web-voidgarden-worlds.md)) |
| `worlds/fill.js`, `worlds/fill-kit.js`, `worlds/fill/*.js` | the fill kit of the non-ground worlds: the surface schedule, the set-piece placer, the kit that draws them and its life modules ([web-voidgarden-fill.md](web-voidgarden-fill.md)) |
| `layers/atmosphere*.js`, `layers/atmo/*.js` | the atmosphere over whichever world shows: storm, noir and the rest ([web-voidgarden-atmospheres.md](web-voidgarden-atmospheres.md)) |
| `layers/veil*.js`, `tsl/veil.js` | the veils (a soft film over the picture, about one section in three) and the effects' registered names: flash patterns, camera moves ([web-voidgarden-effects.md](web-voidgarden-effects.md)) |
| `hero-life.js` | the hero's life: the stages, the song's appetite for each, the children's orbits |
| `layers/centre.js`, `layers/centre-host.js` | the centre piece's seam: which kind a section shows (the hero is the kind `sphere`), the swap and the warm-up, the `ctx.hero` record ([web-voidgarden-centre.md](web-voidgarden-centre.md)) |
| `scope.js`, `scope-fixture.js` | the hero's oscilloscope: the sample window triggered, held and eased, the afterglow, the five placements, the director's pick; the recorded window stills draw |
| `motion.js`, `layers.js`, `layers/*.js`, `tsl/*.js` | the camera's flight and the rig, the layers in order, the shader nodes |
| `dash-wire.js`, `hud-wire.js`, `panel-wire.js`, `hud.js`, `draw/*.js` | the controls, the HUD and the audio panel: rules (pure) and drawing (DOM and 2D canvas) |
| `driver.js`, `debug.js`, `debug-wire.js` | the test driver and the readout with its switches |
| `vendor/` | three.js, unmodified, and three's SMAA node (its two imports pointed at the vendored files) |

## Vendored three.js

Void Garden loads three.js r187 by a dynamic import, only when it is chosen: three build files
(`three.core.js`, `three.webgpu.js`, `three.tsl.js`) under `themes/voidgarden/vendor/`, unmodified
(MIT), and the release's SMAA node (`bins/svolderd/web/themes/voidgarden/vendor/SMAANode.js`, loaded only on a WebGPU tier: the file as it ships, with its two
`import` lines pointed at `three.webgpu.js` and `three.tsl.js`). They are listed in `themes.rs` like any script, and
their licence text (`three.LICENSE`) is kept beside them and not served, as htmx's is. `make vendor-three` fetches the
release from the npm registry, checks its pinned sha256 and writes the four files; a second run writes nothing. The page loads nothing of it for another theme.

## The scene's loop and the tiers

`createGpu` (`gpu.js`) makes one renderer on one of two **tiers**: WebGPU where the browser gives an adapter, else
WebGL2, the floor. A choice (below) can force either. When neither gives a context the theme draws a still of the valley
(an SVG) and says `This theme needs WebGPU or WebGL2`; the keys still write and the feed steps once a second. When there
is no adapter the theme sets the WebGL2 floor itself, so three.js's own console warning never fires. A lost device or
context is not restored in place: the theme is mounted anew, three times at most ([a lost GPU](web-voidgarden-lost.md)).

The renderer's tier, the reason for it (`chosen`, `not a secure context`, `no adapter`), the vendor and the capability
bag (compute, `maxParticles`, whether the neighbour pass exists, a GPU timer) are what `?vg-debug` words as `WebGPU ·
amd`, `WebGL2 · no adapter` and so on. WebGPU's particle ceiling is four times the floor's. Before its first frame the
scene compiles every material with `compileAsync`, so the page stays live while it loads.

The scene holds the shared analysis stream only while it is shown (let go after the core's grace); the dash's `no music
analysis: <why>` reads a second holder of the same stream, open only while the page shows. The clock for the cues is the
analysis' offset to the daemon's ([the visualizer](web-visualizer.md#time)).

**Choosing the tier** (`tier-probe.js`). The Renderer row is Auto, WebGPU or WebGL2. Auto measures both on a browser's
first visit (a moment each, behind a black frame) and keeps WebGPU unless WebGL2 is clearly faster (more than 10 % more
frames a second: a near tie keeps WebGPU, the tier with the larger counts), as the `renderer-pick` preference `{ v: 3,
picks: [{ key, tier, fps }] }` (the last 4 keys); `key` names the browser and its version, the GPU and a class of the
screen's size, so an update, another GPU or another size measures again; a kept pick of another version is dropped, so
each browser measures once under a new rule. A change of the row restarts the scene on that tier at once (the page's
remount of the theme, as a theme switch does it: no reload; Auto measures when it has no kept pick). Why measure: on the
same GPU Firefox's WebGPU can draw the top step at about half the rate of its WebGL2 (the time goes outside the passes,
in its GPU process), where Chromium's is the other way about. `?vg-gpu=webgpu|webgl2` forces a tier for the visit;
`?vg-probe` makes a check's browser measure (it otherwise keeps WebGPU) and `?vg-probe=slow-<tier>` slows one tier. A
tier that throws has failed and the other is measured; after a lost device nothing is kept. On Firefox's WebGPU the loop
keeps the frame polled while it draws (Firefox noticed a finished frame only on a 100 ms timer of its own).

## The feed, the cues and the director

The features, the cues, the conductor, the no-flash rule, explore and determinism are in
[web-voidgarden-vj.md](web-voidgarden-vj.md#the-feed-the-cues-and-the-director).

## The rig and the layers

`motion.js` holds the rig: the clock, the uniforms as time constants, the camera's flight along the
river, and the accents. In 32-bit floats the vertex function drifts from the CPU mirror with the distance flown
(0.02 units after 30000), so past 50000 the depth starts over in the next black ([far flights](web-voidgarden-flight.md#far-flights)).

**The pointer** (`pointer.js`). Live input only: the scene wire's `createPointer` hears the scene
canvas's own pointer events (the corners, HUD and panel are other elements, so a press there never
arrives) and hands each step `mouse` (the follow, -1 to 1 from the canvas's centre, the mouse only,
none while a drag is on), `swing` (the drag's offset, -1 to 1 of the range; a pure function of the
time since the release once let go: 1.2 s, a smoothstep) and `flood` (0 to 1; a click is a press
released within 250 ms and 6 px, the mouse only). The rig turns the swing into a rigid turn of the
camera and its look-at round a pivot 24 units down the view line (the hero's distance), 40 degrees
of yaw and 15 of pitch at most, half in Calm, none in Still, never under the ground. Where the swung
camera would lose the flight's clearance (3.4 over land, 2.7 over water, the sides and the look-ahead
of the flight), the swing shrinks by bisection and is eased back out. The hero keeps to `cam.anchorY`
and `cam.anchorZ`, the flight's own place, so the camera moves round it. A click on Full always floods:
`u.flood` lifts the bloom, the anamorphic streaks and the exposure in
`tsl/post.js` `levelsOf`, and the sky's fog in `layers/sky.js`; Calm gets a soft glow of
0.3, Still nothing. The click window reads the events' own `timeStamp`. `frame(seed, t)` and the stills
pass none of it, so a seed's frame is the same. The style sheet gives the scene `touch-action: none`
(a finger's drag is the scene's) and hides the pointer (`cursor: none`) only under `#voidgarden.vg-dim`:
over the scene, its still, the faded HUD and the unpinned panel, never over an open menu, list or sheet.
`node/voidgarden-pointer.mjs` proves each rule.

**The camera's shots.** Six shots per section, picked per song, with a wild cut on some drops:
[web-voidgarden-flight.md](web-voidgarden-flight.md).

A layer is `(ctx) => { name, group, object, build(seed), update(frame), late(), dispose() }` (`late()`, optional, runs after every layer's update of the frame: what reads a later layer's numbers of this frame); `layers.js` has
the order, and the order matters: **sky** builds the light, **land** the terrain, **river** and
**flora** read both, then **beacons**, **hero**, **particles**, **marks**, **objects** and the **post** chain. `ctx` carries
what layers share: `ctx.terrain = { height(x, z, oct), riverX(z) }` (the seam, set in the land's
factory and again at each build, so a holder survives a reseed), `ctx.land` (the mirror and the shader
nodes of the terrain), `ctx.env` (the light's uniforms) and `ctx.shading` (the fog). Palette colours
are `new Color(hex)`, never hex divided by 255. Every read of one element's buffer by another goes
through `lib.neighbours`, and sprites are drawn by `tsl/sprite.js`, never as a Points object.

**Sky.** Twelve moods (dusk, golden hour, night, storm, dawn, overcast, aurora, eclipse, nebula, neon
haze, double sun, blood moon) with a sun that follows the river's heading, clouds and stars, coloured
from the track's two cover colours through one of eleven palette programs. The cover is the same-origin
`api/v1/host/cover?v=<hash>` drawn at 32 by 32; a missing, grey or failed cover gives the seeded palette. It is decoded only while a GPU scene runs.

**The palette** (`palette.js`, OKLab / OKLCH). A cover's pixels run through one k-means of up to five clusters in OKLab, each pixel weighted by its chroma
(area times chroma), once per cover. Three roles, 60-30-10: the *base* is the dominant hue very dark (L 0.12-0.25), the *secondary* a neighbour 20-40 degrees
away (150 on a drop, the split harmony: `harmonyFor`), the *accent* the strongest other colour of the cover, or a split-complement of the base for a one-colour
cover. No cover, a grey one or a failed load runs the same rules on one colour the seed picks. Chroma is fitted into the sRGB gamut. `setUniforms` (`tsl/lib.js`)
writes `u.colA` (the base's hue at the scene's light), `u.colB` (the secondary), `u.colAccent` and `u.colBase` (the very dark base), eased by `colRate`; `?vg-debug=pal:<dark|mono|colour|none>` forces a made-up cover.

**The light rig** (`layers/light-rig.js`, read by `sky.js`). On a downbeat the whole world's light
changes, like a club's rig: the sky jumps to another hue, the sun swings to a new side and height, the fog
turns another colour, or the palette shifts a step. Four more cues play and end: a *laser* fan (the sun fans to and fro for 3 s and the water runs thin fast fronts, `ctx.lightRig().cue`), a *blackout* pop (the exposure drops to near dark, holds half a second, pops back 70 % brighter and settles), a colour *chase* (the palette runs one turn in steps on five beats, eight in Calm, and ends on the same colour) and a spotlight *sweep* (the sun swings 1.25 rad wide and back over 3.6 s); the gentle intro takes neither the laser nor the blackout. A cue of the first four is a quick move (about 0.3 s) that then holds;
the next starts from where the last left off, over the palette's drift and the land's variation. The gap
is about 8 bars in a build, 2 in a drop, 16 in a long intro, never in a break (the first cue after a
break waits two bars); the song's pace (seed), a spread per cue and the loudness make each gap a whole
number of bars, so there is no fixed bar clock. The action comes from the seed, the cue's number and the
loudness, never the same twice in a row. Pure: a cue is made by a `beat` event whose number is a multiple
of 4, so the same events at any step rate give the same cues and a still (no events) stays at rest.
Calm halves the swing and slows the move; Still turns it off, by the shortest
way to neutral (`levelOf`, written to `u.light`). Uniforms only (`env.fogT`, `env.fogK`), nothing
allocated per step. The palette cue turns the hue of `u.colA` and `u.colB` themselves (`tsl/lib.js`
`setUniforms`: the cover's pair eased as before, then turned by `u.palShift`, which the sky layer writes from
the rig), so every layer follows, the sky and light colours included, with no second shift.

**Land and river.** Terrain is one function with an exact JS mirror (`createTerrain(seed)`). A seed
gives the river's phases and swing, the noise scale, the relief, the valley size and the snow line; a
chain of ten kinds of world (valley, canyon, braided delta, archipelago, mesas, coast, gorge country,
spire forest, highland woods, fjord) in a shuffled bag, never the same twice in a row, flips every
1800 units over a blend of 100. The river ripples, mirrors the sky, foams and carries the bass's light;
waterfalls fall off steep banks. A mute frosts the land and a changed path thickens the fog.

**The river's light.** The water's own pulses, a pattern per section from the song:
[web-voidgarden-flight.md](web-voidgarden-flight.md).

**Land types and the drift.** A land type per world and a per-song morph:
[web-voidgarden-flight.md](web-voidgarden-flight.md).

**The terrain cache** (`layers/land-cache.js`). The land is shaded per pixel from textures, not from noise:
five nested levels of tiles ahead of the camera are drawn into render targets, a few tiles a frame, holding
the height, the normal and the rock's noise (RGBA16F, or a packed RGBA8 where float targets are absent). A
pixel reads a texture, so the land costs about a fifth of what direct shading did, at the same look; far
past about 150 units the cache's texels filter noise that would alias. A new track or a seek draws what is
in view before the first frame shows; a still draws its whole windows, never a tile of the last still. The
cache's layout and texel mirror are pure; `ctx.land.direct` shades from the terrain per fragment and is the
checks' reference; whoever adds a context-lost restore calls `ctx.land.cache.reset()`. The river reads its
bed's depth from the cache and the land's vertices take their height from it. The land takes its octave
count by distance, fewer far away, so there is no seam at a ring's edge, and is drawn near rows first.
While the next world's land is made ahead (`ctx.land.warmWorld(hooks, seed)`), the cache keeps a second set of
targets (another 20 MB, counted in `stats().bytes`) and fills it from the new seed's terrain at the camera's depth
on the new ground line, the coarsest level first and the shown squares only; at the world's change the sets swap
(no clear, the shading's texture nodes follow), and a level the set left unfinished fills a few tiles a frame
under the coarser level that is shown. A world that hides the land makes no set.

**Flora.** Seven kinds of tree (pine, cypress, broadleaf, bare, palm, crystal, willow), rock spires
and far trees as sprites, placed on the CPU through the mirror in three grids (near 72 by 72 cells of 2
units to 84, far sprites 96 by 96 of 3.6 from 70 to 250, spires 26 by 26 of 24 to 330) in a fixed
shuffled cell order, so a share of them thins evenly; they are rebuilt when the camera's cell, heading
sector or the share changes. A trunk is sunk 0.25 into the mirror's height at 4 octaves.

**Beacons.** Four of ten kinds in each world (pillars, masts, a lighthouse, obelisks, a runway, a ring
of stones, crowd lasers, strobing towers, arcs, spotlights; the first world has the sculpted four), as faceted bodies lit by the sun and sky with beams
and reflections, drawn from compute. A body the camera is about to pass shrinks inside 7 units.

**Hero.** The lattice planet by default, large and close, wearing an instrument: a ring of 128
spectrum bars, three band curves, a faint disc and the scope; sections switch the parts on
and off, eased. Fourteen forms (lattice planet, noise icosphere, EQ sphere, torus, cube, helix and spiral,
glyph swarm, the sculpture, and the EQ octahedron, ringed ball, hourglass, wave sheet and trefoil)
and the sculpture's fifteen shapes (knot, gyroid, galaxy, lotus, lissajous, superformula, helix,
moebius, nova, swarm, hopf fibration, vortex, orrery, nautilus, ripple pool). The form picks come from a shuffled bag that holds the sculpture twice (never twice
in a row), so the EQ shapes stay the majority and the sculpture keeps its share. Its size follows
the section (intro 1.7, build 2.7, drop 4, break 2.1). The kick squashes it, a twist sways it over two bars, each bar bends it the other way, the
snare folds spikes and the hats shimmer. In Full every section also bursts the sphere into particles
that reform.

*Colour.* The wires of the lattice and the icosphere (and of the children) are drawn in the palette's
two hues, never added up: a gradient across the sphere on the screen's diagonal, the bass leaning it to
the warmer hue and the highs to the cooler, the rim toward the cooler, the grey of the middle taken out
so the hue stays. Each wire is capped at 0.9 of full strength (only a peak's pulse lifts it past, so a
wire is white only in that flash) and is blended over the body, not added, so where lines crowd at the
rim they stay a grid. The body is darker, not brighter: the halo is a dim tint that hides 0.55 of what
is behind the sphere. Nothing is blurred or glowing. The check holds the rim's wire-to-body contrast
at or above the old white wires' (0.73 on a still of the lattice; the new ones read about 0.8).

*Life.* The sphere has a life that is neither a bar clock nor the same for every song
(`hero-life.js`, pure, from the seed and the numbers it is handed). Stages: the seed (a tiny
sphere), growing, whole, **split** (2 to 5 orbiting children, the body shrunk or gone), fusing back,
**dissolving** into motes (the wires become the EQ sphere's particles, scattered, and gather again) and
a shrink to the seed again with a new form. Beside them the fourteen forms and fifteen sculptures are the
other things completely. The director's moments (a peak, a jump of the flux, a section) are only
offered: each song takes a kind with its own appetite (drawn from the seed, one may take none), a
section's chance for a split, dissolve, rebirth or a new form is weighed by its type and the energy,
and a restlessness that builds with the energy and the flux (a time of its own, 25 to 110 units) makes
the life move on its own when no moment came. A seed may never split; another dissolves on every drop
or splits on every drop. The same act twice running is less likely. An explore morph is always taken (kept and paid when the sphere is whole again, if a stage is open);
Calm never splits or dissolves and closes what is open; a probe frame (`dt` 0, the stills) is the whole
sphere. The children are one draw: a geometry of five small lattices whose places come from uniforms
(one pipeline); the budget's hero rung draws 5, 3 or 2 of them.

**The scope.** The hero's oscilloscope draws the sound itself, from the frames feed's sample window:
[web-voidgarden-music.md](web-voidgarden-music.md).

**Particles and compute.** The EQ forms and the sculpture are stateful: a compute pass keeps each
particle's offset from its form and its velocity (a damped spring), a burst is an impulse into that
state, and the form is recomputed from the keys each frame. Counts: EQ forms 22000 (WebGL2) or 44000
(WebGPU), the sculpture 40000 or 100000, the swarm 6000 or 24000; all are scaled by the budget's particle
share and held to the cap. The swarm's motes carry trails; on WebGPU a neighbour pass reads six other
motes (separation, cohesion, alignment), on WebGL2 there is none and they fly on steering alone.
**A compute pass on WebGL2 may name at most four storage buffers** (each is a transform-feedback
output); a fifth makes the pass write nothing and say nothing, so every pass is split to stay within it.

**Post.** `tsl/post.js` is a chain (its nine shared bloom passes are wired once, by the first build of any composite: later builds of a spare or a lens plan never remake their pipelines): bloom with a second octave, anamorphic streaks, a chromatic split,
grain, VHS bleed, datamosh, pixel sort, the lens, a 1-bit grade, barrel and heat haze. The
accents (barcode, datamosh, pixel sort, VHS, flare) are Full only. Every read of the scene in the chain is held to 0 to `SCENE_MAX` a channel, 0 where it is no number (`soundColour`), so one pixel cannot take the picture over. The chain
draws the scene once per frame, skips the effects that are at rest, and `nopost` bypasses it. A big
graph costs even where its branches are skipped, so the composite is built twice: the full one and a
lean one with only what a picture at rest draws (barrel, chromatic split, light, tone, the drain and the
cover (a mix each), vignette, grain, dither; its fragment shader 4 % of the full one's). A latch draws the
full one from the first render in which any moment, hit, drift, lens, accent, haze, tear, 1-bit grade,
or black hole has a strength over `REST_EPS` (a world's post hook is under both composites and forces neither), and the lean one again after `REST_RENDERS` (30)
renders at rest; both are compiled at the first render, and at rest they are the same arithmetic, so a
swap shows nothing. Both carry the film finish and end in the edge smoothing ([effects](web-voidgarden-effects.md#the-film-finish-and-the-edge-smoothing-tslpostjs)).

**Lenses, objects and marks.** The lenses (a style inside a shape, up to three at once) in the post composite and
the objects in the world: [web-voidgarden-content.md](web-voidgarden-content.md); the track's analysis as small
pieces of the world (the `marks` layer): [web-voidgarden-music.md](web-voidgarden-music.md).

## The draw order: backdrop and front

At full share one pass draws everything. Below it the frame is two passes: the **backdrop** (camera
layer 1: sky, land, river, flora) is drawn into its own target at the budget's share of the canvas and
the **front** (layer 0: hero, beacons, particles) at the canvas's own size over a quad (layer 2) that
writes the backdrop's colour and depth (`depthNode`, always-pass), then the post chain. So only the far
picture gets coarse and the central sphere stays crisp. The backdrop's depth is read nearest and its
colour bilinear, so a cut where the hero meets a land edge is the backdrop's texel. The sky is drawn
after the opaque land, at the far plane, so it shades only the pixels it shows. The hero and the
beacons' lights draw after the water, so the hero never sinks behind the river.

## The frame budget

`budget.js` is pure: it is told each frame's cost and says which step to hold. Its aim is a smooth 60
draws a second where the screen and the GPU allow it (a desktop) and an even 30 otherwise (a phone, or a
screen that cannot show 60). At 30 the frames are paced evenly (`capped`).

**The ladder** (`ladderOf(base, coarse)`) is a hierarchy of small steps in the order a viewer notices
least (`GROUPS`):

1. the backdrop, in two rounds: the sky's detail (cloud octaves 4, 3, 2), the water's (the two finest
   ripples), the land's detail normals, its rings (.75, .55, .4), the trees (.7, .5), then the backdrop's
   own resolution (.9, .82, .75, then .67, .6, .55, .5);
2. the particles (.7, .5, .3);
3. the post chain's cost (its bloom drawn at half its size);
4. the effects (the bloom's second octave and the depth of field, then the grit, then the edge smoothing);
5. the hero's particles (.6, .35);
6. the frame's whole resolution (0.82 down to 0.3; a phone 0.75), as the last resort.

The land's rings are not dropped by default beyond those rounds: at half the vertices a mesa's terraces
turn jagged. A density above one pixel per CSS pixel on a hi-DPI screen goes with the backdrop's first
round, long before the effects or the hero; the backdrop is never drawn under 0.3 pixel per CSS pixel.

**Reading the cost.** The GPU's own time is read where there is a timer: the WebGL2 tier through
`createQueryTimer(gl)` (the renderer's own tracking is off there and only one query may be open; Chromium
gives it, Firefox does not) and the WebGPU tier through the timestamps, which sum the compute passes too
and are divided by the renders since the last read (one frame's time, not an eighth). Without a timer the
draws a second are the evidence. One reading alone over the limit decides nothing, the next one does. The limits follow the display's own refresh rate, read from the offered
frames (24, 25, 48, 50 where steady, else 60 or more), at 0.92 of it, so a 50 Hz screen is not walked down
for pacing the 30 cap at 25. A step down is quick (a second a step, two when far over); a step up waits for
a calm spell (12 s; 2 s on a desktop while the GPU's own time is under `idle` (0.4) of the limit and the draws
hold their floor, so a clearly idle GPU is back at full detail from the end of the quiet steps in about
1.4 min, not 5.2) and is on trial (5 s), and the way up shuts for 60 s, doubling to 480 s, after a trial
that was too much. While chasing 60 only the backdrop's steps are spent; after `chaseSteps` (5) of them
it judges whether the rate rose by `chaseGain` (4 a second), and if not it settles on 30 at the least step
that holds it, found from the costs read on the way down. So a GPU that can do 30 at full detail gets full
detail at 30. A chase (at 60 or at 30) keeps its steps until the rate has held its floor for `chaseKeepS`
(3 s), so a rate that hovers at the floor (a page starved by other work) never walks the ladder down; the
steps of a chase that raised nothing, and a VJ rung given up on the rate alone, are open again at once
(not shut for `retryStepS`). A chase of 30 that raised nothing rests the rate rule 300 s, doubling to
1200 s (`rateOffMaxS`); the rate is still read while it rests. 60 is tried again on trial whenever its wait
is over and the draws hold 30, for as long as the page holds 30: the wait is 60 s doubling to 240 s, each moved
by up to a quarter (`retry60Jitter`, seeded), so a load that ends gives 60 back within 3 to 5 minutes without
a reload, and a slow GPU that fails every trial spends about a second at 60 every 3 to 5 minutes (60 held for
30 s starts the wait at 60 s again); at the end of the backdrop's steps, or at the step it stands on
where the GPU's own time there is under 0.6 of 60's limit; it goes back to 30 at once when the GPU cannot hold it, and is not tried while the
bottom step read over twice the 60 limit lately. At 30, beside a GPU that is not what is slow, the steps end with the backdrop's.

**Kept.** The budget keeps where it settled per browser as `{ v: 4, key, step, fps }` (`key` is the
tier, the GPU and a class of the screen's size), so another GPU or a window of another size starts at the
top and reads again; a version that is not 4 is read again from the top. A resize maps the current levels
(scale, particles, rings, look) onto the new ladder by meaning. A phone starts one step down with a render
scale never under 1.0 (the last resort 0.75). The Detail row: Auto is all of this and is the only mode
that writes the kept tier, High pins the top (it also lifts a phone's cap), Low pins the lowest step; an
explicit choice does not step back up. `driver.forceDrawMs(ms)` turns the draws-a-second rule off for
a check, and `driver.hold(step, fps)` holds a step.

Known edges are in [the known issues](../known-issues.md#void-garden). `make voidgarden-measure` prints
the cost of a step, what the budget settles on and a still on the machine's GPU
([the checks](web-voidgarden-checks.md#measuring-on-a-real-gpu)).

## The dash, the HUD and the panel

**The dash** (`dash-wire.js`, `draw/dash.js`). On a desktop two dark-glass capsules in the bottom corners: left, the
device and `This computer`, then the volume (`−`, the figure, `+`, mute) and the input as one chip that opens a
list; right, the cover and the track (the theme draws the track, because the theme fact `Cover` is the theme's to
show), previous, play or pause, next and the explore keys. On a phone the features chip and one capsule (volume,
play, `⋯`), the sheet behind `⋯` holding the rest, every target 44 px (desktop keys are 34 px with a 44 px hit area
through `::after`). `Device controls…` is the first row of the theme's menu and opens the core's popup; every target
the dash does not draw (power, modes, bands, presets, slots, controls by kind, the computer's points and bypass) is
reached through `core.driver.controls`. A held key repeats by the core's rule (380 ms, then 70 ms, ending at 10 s);
`↑` `↓` step the volume the same way; a hold ends when the side shown changes. No wheel over the volume figure.

**The fade.** The class `vg-dim` on the page fades the chrome by opacity alone, after `fade-after`
seconds (3 by default, 4 on a phone; a hand-set preference). Trouble, a held key, an open list, the
keyboard focus in the corners and a mouse over them hold it up; the input that wakes it only wakes it
(on a touch screen; a mouse's move wakes it before the click). The HUD dims with it.

**States** (the core's `page-mood.js`). `data-mood` on the page is `ok`, `unreachable`, `lost`, `wait` or `nocap`;
the scene dulls and is redrawn 500 ms apart while reading again or resting, the dash is inert while out
of reach or lost, and a quiet line or a card (with `Try now`) says so in words. The press that wakes a
faded card only wakes it.

**The HUD** (`hud.js`, `hud-wire.js`) has three modules of real readings. *Host*: output, format, the
computer's EQ with its curve as a 64-value sparkline over -12 to +12 dB, crossfeed, virtual speakers,
loudness, VU L and R in dBFS (the RMS from the levels' bytes with a held peak and the over lamp; the
levels stream is held only while Host shows and the page is visible) and the signal path (amber when it
changes the sound, with the PipeWire config chip, drawn whenever the daemon sent a check and opening
`setup`). *DAC*: volume with its bar, input and rate, the profile's own controls by kind and the link
with the signal bars, the model's own words (`−58 dBm live`, `advert`) and 8 s of history. *Amp*: power,
tone, loudness and one bar per meter; none for a declared, unlinked hop, which has no model to read. A
row the model does not carry is left out. Words are DOM text; bars, sparklines and the history are one
aria-hidden 2D canvas over the rows' empty slots. The **director's moments** bring a module in: at the
start every module shows 5 s; a section change shows Host 4 s (a drop the Amp too); a new track the DAC
4 s; the path starting or ceasing to change the sound 5 s and a new rate 4 s, both Host. One module per
slot; one at a time on a narrow window; while the panel is Spread every module is in. A module's strength
is its opacity alone (0.25 s in, 0.4 s out). A top line (device, link words, the verdict or the trouble)
shows on a desktop, fading with the chrome; a phone has none.

**The audio features panel** (`panel-wire.js`, `draw/panel.js`). Panel, Spread or Off (the `A` key and
the Audio panel row cycle it; the driver's `operate('Audio panel', { mode })` writes the preference like
a menu change). The ten features each have a 24-segment bar with a peak hold and ticks and a three-digit
figure; the traces are 18 s with marks at -15, -10 and -5 s, then the lamps, the rate, the seed and Q, in
the scene's own palette. The lit segments carry 12 % less light than the plain accents and each peak hold
is its bar's own hue, a touch brighter (never white); the three accents drift on the scene's time
(periods of 23, 31 and 41 s) a third of the way towards the next accent's hue and back, pure from palette
and time (still on Still). It fades with the chrome (3 s, 4 s on a phone; `vg-dim`) and only input wakes
it; `Pin features panel` keeps it from fading (the preference `panel-fades` is its reverse).
Spread lays the features around the screen (bass, mids and highs as upright meters with a trail at the
bottom left, loud and novelty strips above, centroid and flatness dials, left, right and width rows). On
a phone the chip opens a compact box at the top with two columns and 9 s of traces; a phone turned
sideways takes the phone layout. The traces are the 2D canvas's on both tiers.

All these run on the scene's time (the sum of the steps' `dt`), except the dash's hands (held keys, the
idle fade, the card's seconds), which read the real clock. The HUD's and the panel's classes all start
`vg-h-` and are under `#vg-hud` and `#vg-panel`; the bottom of the screen is the dash's (`--vg-dash-h`).

## Menu rows and preferences

The preferences are under `svolder.theme.voidgarden.<name>`, kept per browser; where the browser keeps
nothing a choice stands for the session (the mount puts them behind a memory layer for the scene's use
and gives the core's back at unmount).

| Row | Preference | Values |
| --- | --- | --- |
| Motion | `motion` | `full`, `calm`, `still` (starts on Full; the system's reduced motion is not read) |
| Audio panel | `panel` | `panel`, `spread`, `off` |
| Pin features panel | `panel-fades` | on by default |
| Detail | `detail` | `auto`, `high`, `low` |
| Renderer | `renderer` | `auto`, `webgpu`, `webgl2` (a change restarts the scene) |
| Slow start | `slow-start` | off by default; a calmer first 20 minutes of music ([slow start](web-voidgarden-slowstart.md)) |
| (hand-set) | `fade-after` | seconds |

## The readout and its switches

`?vg-debug` shows a readout whose first line names the tier; `?vg-debug=nosky,noland,noriver,noflora,
nobeacons,nohero,noparticles,nomarks,noobjects,nopost,nodash,nohud,nopanel` also turns the named layer or part off from
the first frame, to find on a phone what costs the most. The query rides through the core's routing; a
fragment does not. A style word forces nothing without its world or lens (`world:tunnel,tubeform:hex`). `lens:<style>` and `shape:<shape>` keep one lens on in any section, in Full motion; `shot:<name>` keeps one camera shot on
(`shot:plain` is the old flight with none), `cut:1` cuts on every shot change and peak and `cut:<kind>` cuts of that kind only (the flight note);
`river:<pattern>` keeps one river pulse; `obj:<name>` one object (the content note); `land:<type>` and `morph:1` one land type and its drift,
`arch:<name>` one archetype, `ripple:<seconds>` holds the kick's light band at that age; `light:<cue|off>` one light cue; `dof:<0 to 1>`, `aa:<none|fxaa|smaa>`,
`ash:light|dim`, `shafts:on|off`, `haze:off` (the atmospheres note); `sky:<mood>` and `program:<name>` one sky mood and one palette program; `part:<intro|build|drop|break>` holds the camera in that song part ([flight](web-voidgarden-flight.md)).
Each lane's note holds its words: `formmorph:1` ([lens forms](web-voidgarden-lens-forms.md)); `bands:<thin|pair|sweep|beat>[-turn]` the barcode accent's form ([content](web-voidgarden-content.md)); `slab:<form>` and `slabbody:<body>` the centre's slab ([centre](web-voidgarden-centre.md)); `tube:sponge|land` the tube's kind, `spongeform:<round|square|hex|flower>` and `spongecell:<small|large>` the sponge's form and cell size ([sponge](web-voidgarden-sponge.md));
`tubeform:<round|square|hex|flower>` the land tube's section, `tubewin:on|off` its windows, `tubefork:on|off` a side bore about 150 units ahead ([flight](web-voidgarden-flight.md)); `spire:<needles|slabs|columns>` the rock spires' form and `spire:<bare|moss|frost>` their cover (both may be asked), `flora:<word>` plants that row everywhere (`flora:crystal` the crystal grove) ([content](web-voidgarden-content.md)); `crystalform:<cluster|spire|shards>` the pillars' crystals and `chimney:<slim|stacked|twisted>` the masts' silhouette (content); `shoal:on|off` forces the sea's glints or draws none ([worlds](web-voidgarden-fill-worlds.md)). `cover-lens:<duotone|halftone|tiles|tint|kaleido|reflect>` keeps that cover effect on, `cover-card:<effect>` draws it on a still from a fixture cover ([cover](web-voidgarden-cover.md)); `slowstart:warm|full|off` pins the slow start's pace ([slow start](web-voidgarden-slowstart.md)). `?vg-gpu=webgpu|webgl2` is above.

[Back to the web themes](web-themes.md).
