<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the effects

The effects are what the live VJ and the scene add on top of the picture: flash patterns (hits), camera moves (a shot,
a cut, a hit, a moment) and the veils, a soft film over the finished picture. The new names join the pools the VJ
already picks from, so the rates stay as set in 0.43.0 and the fresh-first memory spreads them. The theme's page is
[web-voidgarden.md](web-voidgarden.md), the VJ is in [web-voidgarden-vj.md](web-voidgarden-vj.md), the checks in
[web-voidgarden-checks.md](web-voidgarden-checks.md).
The album cover's six effects and the reflection are in [web-voidgarden-cover.md](web-voidgarden-cover.md).

## The names and where each body goes

Every name below has its body (`NO_BODY` in `tsl/hits.js` and `NO_BODY_MOMENTS` in `vj/state.js` are empty); the sections
after the table describe each body.

A name that is registered and has no body picks, costs its slot and draws nothing: the conductor's pick, the budget's
cost and the memory are the real ones, so the rates the sim reports stay the real rates when a body arrives.

| Name | Kind | Registered in | The body goes in |
| --- | --- | --- | --- |
| `blinders` | hit | `vj/state.js` `HITS`, `tsl/hits.js` `HIT_SPEC` | the flash pass (`tsl/flash.js`): palette-coloured blinders alternating left and right on the beats |
| `strobe-run` | hit (jerky) | same | the flash pass: 4, 8 then 16 flashes over a bar into a drop (picked before a drop) |
| `ring-burst` | hit | same | the flash pass: a ring of light from the centre place (`centre` uniform) |
| `sweep` | hit | same | the flash pass: a bar of light across the picture (built: the pass's one real body) |
| `camflash` | hit | same | the flash pass: white, then a slow fade over a held frame (the hold counts as `vjfx`, `scene-wire.js` `drewOf`) |
| `crash` | hit | same | the camera (`motion.js`, `vj/timewarp.js`): a fast push onto the centre record's `at` |
| `roll` | hit (jerky) | same | the camera: a barrel roll on a drop, as a VJ hit |
| `rise` | moment | `vj/state.js` `MOMENTS` | `vj/timewarp.js`: a quick climb out of the world showing everything below, back over a bar |
| `race` | shot | `motion.js` `SHOTS` (already there) | `motion.js` `shotOf`: the speed building over a bar into the drop, streaks, the lens widening |
| `whip` | cut | `motion.js` `CUTS` (already there) | `motion.js`: a fast blurred turn between two shots on a downbeat |

- `HIT_SPEC` gives each new hit its length in beats, its Calm gate (`strobe-run` and `roll` are jerky: `JERKY` in
  `vj/state.js`, never shown at Calm) and `when`: `any` (a section start or a drop), `drop` (`camflash`, `crash`,
  `roll`: only at a drop) or `pre-drop` (`strobe-run`: only about a bar before a pending drop, from the pick point the
  conductor asks once per pending drop, `PENDING_S` equal to the director's). A drop has one hit roll (`dropHit`), made
  at that point: when it passes, the freshest kind a drop may show decides. A pre-drop kind starts then and is the
  drop's hit; otherwise the drop owes a hit, picked fresh-first when it lands with no second roll. A drop with no
  pending phase before it rolls at the drop as before. `FLASH_HITS` and `CAMERA_HITS` (`tsl/hits.js`) name the hits whose bodies are not in the hits
  stage: the stage gives them no strength and no `on`. `FRAME_KINDS` lists the stage's own whole-frame kinds (white, black, plug, strobe), none of the new ones.
  `NO_BODY` lists the hits with no body yet (`sweep` has one); `NO_BODY_MOMENTS` (`vj/state.js`) the moments (`rise`).
  A body removes its name from the list. `FX_RELEASE=1` makes the harness fail while either list has a name.
- The debug words `hit:<name>`, `moment:<name>` and `shot:<name>` parse the new names with no change; `veil:<name>` and
  `veil:none` are new (below).
- Still and reduced motion fire none of the new hits, moments, shots or cuts (the conductor starts nothing at level 0;
  the rig shows no shot or cut below Full). Calm softens, and never picks a jerky hit.
- `barrel` is already a cut and stays. The `roll` hit is the same turn started by the VJ (its pick, cost and memory)
  instead of by the rig's seeded drop cut; the body should start the rig's barrel kick from `V.hit` and keep the
  seeded cut from firing beside it.

## The veil category

A veil is one soft film over the picture: `grain`, `leaks`, `scanlines`, `dirt`, `corners` (`VEILS` in
`layers/veil-kinds.js`). It is seeded scene content, not a VJ pick.

- `pickVeil(seed, section, avail = VEILS)` is pure (the layer asks it with the track's seed, the director's `worldSeed(0)`, not the world's: a world change inside a track keeps the pick and the passes; only a still or a new track lets them go): about one section in three (`SHARE`) shows one, one name at a
  time, held for the whole section (the same seed and section number always give the same answer). Nothing live (the
  VJ, the wall clock, the music) enters it. A still takes the veil of section 0, so a third of the seeds show one.
  `avail` is the names that have a body; the share does not change with it.
- The category is `veil` in code (the word "overlay" names the HUD layer) and is in `vj/categories.js` `CATEGORIES` so
  the checks and the readout know the names; the conductor never swaps it.
- `veil:<name>` keeps that veil on in every section, `veil:none` none (`ASKED.veil`).

### The pass (`layers/veil.js`, `tsl/veil.js`)

- A veil is a pass of its own: a full-screen quad (`QuadMesh`) alpha-blended over what the post chain left on the
  canvas, with no tone mapping or colour conversion (the picture is display values), like the cover lens. Nothing of it
  is in the post composite, the lean composite, the lens or the hits stage; a pass exists only while a veil shows or
  waits for the next section.
- The layer exposes `over()`; `layers.js` installs one wrapper on `ctx.render` that draws the chain, then each shown
  layer's `over()` in list order (whip blur, cover lens, flash, veil). The veil is built before the post layer and has no object
  in the scene. `hide()` (a bisect switch or a world that hides layers) skips the draw until the next update. The
  pass reads the bloom render target (`ctx.chainTextures.bloom`) for bodies that want it (black without it).
- Made ahead: the next section's veil is known (the pick is pure and computed only when the section changes). The pass
  is made at a quiet half bar (the third beat of a bar) about two bars into the section (`AHEAD_BARS`), never on the section-change frame, and
  drawn once at strength 0 on the canvas (the first draw builds the pipeline). The section change fades the veil on
  show out over `OUT_S` and puts the next one in over `IN_S`, adopting that pass: the first frame a veil shows builds
  nothing. While a veil fades out, the pass held ahead is the wanted one, so a swap never rebuilds it. A pass that is
  not wanted any more is freed unused; a pass on show is freed only after its fade, or by `dispose()`.
- A still (`build(seed, true)`) shows the veil of section 0 whole at once and makes nothing ahead. A forced word keeps
  one veil and makes nothing ahead.
- `layer.state` (`name`, `k`, `next`, `made`, `warmed`, `wanted`, `drawAmount`) is the readout the checks use.

### The body contract (what the other four veils fill in)

`tsl/veil.js` `SHADERS` is the table of bodies: a body is `({ T, S, u, amount, res, seed, bloom }) => { rgb, alpha }`
(`seed` is the section's own number from `veilSeed`; `bloom(uv)` samples the chain's bloom), nodes for the
colour of the film and how much of the picture it covers at each pixel (0 to 1, before the strength `amount` the layer
sets, 0 to 1). `createVeilMaterial` wraps it in a `NodeMaterial` (transparent, no depth) with `amount` and `res` (the
drawing buffer's size) uniforms. A body that depends on a place reads `screenUV` and states its y convention (y down on
both backends: 0 at the top); `grain` reads the pixel's own coordinate and has none. A new veil is one row of
`SHADERS` plus its numbers; `BODIES` follows the table and `AVAILABLE` in the layer is `BODIES`.

`grain`: specks of white and black on a cell of `GRAIN.cell` pixels, a new set `GRAIN.hz` times a second, the densest
speck covering `GRAIN.alpha` of the picture. Its animation follows `u.time` (the step wraps at 997 so the hash keeps
its precision), holds still while `u.calm` is on, and the seed offsets the hash, so sections differ.

## The flash pass (`layers/flash.js`, `tsl/flash.js`)

One pass of its own for the flash patterns, like the veil's: a `QuadMesh` blended One / OneMinusSrcAlpha over the chain. It is
made once at a quiet half bar (`QUIET_BARS` bar after the live VJ began to run) and drawn once at strength 0, and kept
until `dispose()`: a world change, a rebuild or a long quiet leaves it, and an idle pass draws nothing. A flash hit's own
frames build nothing; a hit that comes before the quiet point makes the pass on its first frame (the one case). `levelOf(kind, age)` is pure (`LEVELS`: `sweep` rises over 8% of the hit and falls over
25%); a flash hit with no `LEVELS` row draws nothing. Uniforms: `kind`, `level`, `phase`, `seed`, `centre` (the hero
record's `at` projected by the frame's camera, y down: 0 at the top). A new body is a row in `BODIES` plus a row in
`LEVELS`. Still and level 0 make nothing.

## Checks

`scripts/web-checks/node/voidgarden-effects.mjs`: the registered names and words; a body-less hit draws nothing; the
pick (pure, one in three, one at a time, held); the sim over an hour of the real conductor (moments, hit picks and
rare specials against 0.43.0's numbers, every new name picked, no name repeats before the others have shown, a rare
special five minutes after the last, a body-less hit pays its cost and holds the slot); Still and reduced motion for
each category (hits, moments, shots, cuts); the layer against the real module with a fake renderer (the warm is called,
the swap builds nothing, the first shown frame draws a pass already drawn once, a wait is adopted or freed unused, the
pass on show is never freed early, a still equals itself with the VJ running, no veil in the post files); the layer
list draws the passes in order; the grain hash wraps and holds at Calm; the flash pass (pure levels, made and warmed
on the first hit, freed when idle, nothing at Still); where each hit is picked (`when`, the pre-drop point).

## The camera moves

All five are the live VJ's: a still or a frame of a seed carries no `V`, so none of them shows there, and at Calm or Still
the rig shows no cut, no race charge and no blur (the conductor starts no hit or moment at level 0; Calm halves `k`).

- **whip** (`motion.js`): the rig's `whip` kick (a 95 degree yaw decaying over about 0.6 s). With a live `V` at Full, a share
  of the shot changes the music's energy asks for (`WHIP_SHARE`, decided per shot from the seed) waits for the next phrase
  boundary (a section, or a bar four on) and turns on it, if the last hard cut was four bars ago: the whip always comes with
  a shot change on a downbeat. With a live VJ the drop's
  seeded cut is never a whip (the section change lands wherever the director's timer ends); the `cut:whip` word still cuts one.
  The kick's rate is `u.whip` (signed, 1 at its start). "Live" is a conductor that sets `V.part`, at Full, with `V.level` above 0:
  a neutral `V` (vj:off) and reduced motion fly the seeded path.
- **roll** (hit, `motion.js`): while `V.hit` is `roll` (Full only), the barrel kick starts with the hit and no other cut
  starts, so the seeded barrel stays quiet; the cut itself is unchanged.
- **race** (shot, `motion.js`): with a live `V` the race cruises below its top speed and builds up to it as its charge fills
  (`cur.charge`: the build's tension, or the pending drop's approach over `RACE_PENDING_S`; `u.race`), the lens opening by up to
  `RACE_FOV`; the build does not slow it. The charge is `u.race`. The lens never passes `FOV_MAX`.
- **crash** (hit, `vj/timewarp.js`): the camera pushes `CRASH_PUSH` of the way to `subjects.hero` (the centre record's `at`;
  `scene-wire.js` fills it for a crash) and the lens narrows, in over a fifth of the hit and out over the rest; never nearer
  than `CRASH_NEAR` and never under the ground. It lands on a camera moment's pose too. Without a centre piece it does nothing.
- **rise** (moment, `vj/timewarp.js`): a climb of 36 to 56 units over the first `RISE_UP` of the moment, the view tipped down
  onto the land ahead and the lens opened, held, then let back down over a bar (or half the moment).

### The blur pass (`layers/whipblur.js`, `tsl/whipblur.js`)

The whip's smear and the race's streaks are a pass of their own, like the flash pass: a quad added over the post chain's
picture (light added to the finished picture, so blacks stay black), reading the chain's scene-pass copy (this frame's scene
before the grade, toned and encoded as the composite does and dimmed at the corners; `ctx.chainTextures.prev`, `exposure`,
`historyOn`) with 12 taps jittered per pixel. The whip smears along x by its rate; the race smears toward the screen's
middle, strongest at the edges. The pass is made once, at the third beat of a bar after `LIVE_S` seconds of a live VJ, kept
through `build()` until `dispose()`, and drawn once at no strength before it shows; a move that comes before it exists shows
no blur, and none is ever made on a move's or a switch's frame. It draws nothing while the chain keeps no previous picture
(the budget's grit rung off) and a quarter as much under a frame hit, a warp, a journey or an inverse moment, and none under a blackout moment. A camera moment that holds the pose
zeroes `u.whip` and `u.race` in the timewarp. `blurOf(whip, race, out)` is the pure answer (the whip wins while it turns).
The smear reads the scene-pass copy, which is taken before the world's and the atmosphere's post hooks: a whip in a graded look
(hazy underwater, noir, blacklight) adds light that the hooks did not grade.

## The flash patterns (the bodies)

Five hits are drawn by the flash pass: `blinders`, `strobe-run`, `ring-burst`, `sweep`, `camflash`. Each is a level over its
length (`LEVELS` in `tsl/flash.js`, pure, `p` the share of the length gone) and a body of nodes (`BODIES`). The pass blends
with One / OneMinusSrcAlpha (not three's `premultipliedAlpha`, which also multiplies the colour by alpha): the body's light is
added (`rgb * cover`, the blend's alpha 0) and the picture under it is dimmed by the `dark` uniform (`DARKS`, only the strobe
run has one). The palette's colours (`colA`, `colB`) are lifted toward white. No flash limit applies (Void Garden's own
call); Still and reduced motion fire none, Calm halves the soft ones (`V.hit.k`) and shows no jerky one: a `strobe-run` that
is in force when Motion drops to Calm ends at once (the layer, as the hits stage does for 0.43.0's `strobe`). Forced `hit:`
words fire on the next downbeat, so no body assumes a drop follows.

| Hit | Length | Level | Body |
| --- | --- | --- | --- |
| `blinders` | 4 beats | a pulse a beat (`BLINDER_BEATS`), lit at once and dying away | a lamp on one side lighting about 75 % of the width, the side swapping each beat (the first from the seed), `colA` left and `colB` right |
| `strobe-run` | 4 beats, picked a bar before a drop | 4, 8, then 16 flashes a bar: 1, 2, then 4 a beat, as 2 flashes over the first half, 2 over the next quarter and 4 over the last (`STROBE_RUN`); the crest grows. At most 8 Hz at 120 bpm, so a frame of 30 or 60 a second shows every flash | the whole picture, a touch less at the middle, almost white; between flashes the picture is dimmed to 40 % (`dark`) |
| `ring-burst` | 1 beat | lit over 5 %, then dying away | a ring from the centre record's place (`centre`, projected with the frame's camera, y down) growing past the corners and widening, a short core at the start; distances in screen heights, so it is round |
| `sweep` | 4 beats | 8 % up, 25 % down | a soft bar crossing the width |
| `camflash` | 2 beats, at a drop | white by 4 %, then a slow fade | white over the whole picture, a warm touch off pure; with the heavy rung, over a held picture (below) |

The camera flash's held picture (behind `vjfx`): `startHit` sets `V.hit.hold` for a `camflash` only at Full and where the
budget affords the heavy VJ items (`input.afford.vjfx`; a `hit:` word does not force that rung, so a forced flash holds only
where the rung is on). The flash then fades over a frozen frame: on the hit's first frame the layer draws a capture quad
(`createCapture`) that adds nothing to the picture and, as three draws it into the canvas, copies the finished canvas
(three's `viewportTexture`: the copy is made during the draw, where the canvas is the render target; a copy made outside a
render pass reads three's internal frame buffer target, which the post chain never draws into). The camera flash's body
then draws `mix(mix(live, copy, w), light, cover)` over the whole picture at the full draw rate, `w` rising with the level
(full by a quarter of it) so the live picture comes back as the flash dies. The copy is one canvas-sized RGBA8 texture that
lives with the pass; the capture quad is drawn once with the pass's warm, so no pipeline or node is built on the hit's frame.
Without the rung the flash draws white fading over the live picture, and no scene draw is skipped either way. `drewOf`
counts a camera flash as a `vjfx` frame only when `V.hit.hold` is set.

All five bodies are in the one flash pass, so the warm at the quiet half bar compiles them all (the camera flash's capture
with them), and a hit of any pattern builds nothing. The pass is not given the post chain's `held` pair: `held[0]` is the pre-post scene copy that
drift swaps, and no body reads it. The step code (the layer's `update` and `over`, the levels) makes no object,
closure or array; `node/voidgarden-flash.mjs` scans it.

Checks: `node/voidgarden-flash.mjs` (the levels' shapes and counts; the strobe run's flashes seen at 30 and 60 frames a second,
at four tempos and four frame phases, 2, 2, 4 and each step faster than the last; every body built with the real TSL; the warm
on the real layer; the ring's centre y down; the camera flash's capture, once per held hit and only where the hit holds at Full; Calm; the forced words, Still;
the allocation scan) and `voidgarden_flash.py` (each pattern differs from rest by its own floor and from the others, the sweep
sampled mid-crossing, the blinders swap sides, the strobe run's dark, the camera flash's frozen frame (the camera moves after
the capture and the held picture still matches it), no light at Still, the first hit frame builds the pass and the first shown frame builds nothing, on fresh pages in both
engines).

## The text lenses (`type`, `ascii`; `tsl/lens-type.js`, `tsl/lens-ascii.js`, `layers/glyph-lens.js`)

The two styles replaced the falling code; their words, rotation and looks are in web-voidgarden-content.md ("The two text
styles"). Their bodies are their own files, called from the styles' branches in `tsl/lens.js` (the lens composites build them
per plan like every style).

- The letters are characters of the marks layer's atlas (`ctx.atlas`, read in a window of the cell), edges soft by `rampEdge`
  (a ramp never under a pixel and a half of the field's slope). y convention: the pixel and the picture's uv are y down, the
  atlas rows run up, so a cell's own y is flipped.
- Live input is the feed's alone: the words, the kick and the cut come only when the frame is live (a frame of the live VJ,
  whether or not time passes in it; a still never carries a VJ). A still, a frame of a seed, a frame with no VJ and Motion
  Still draw the fixture title in layout 0, so a still with a title loaded equals one without. Calm halves the kick and the
  cut, Still fires none.
- The feed changes the words only on beat events (snare, every second bar start, a drop for the layout); silence, pause and
  Still change nothing. A step allocates nothing.
- Checks: `node/voidgarden-glyphs.mjs` (the feed, the layouts, the uniforms, the shader source), `node/voidgarden-lens-type.mjs`
  (the styles' places, the rotation in the picks and in the director, a still free of the live words, the beat-only changes, the
  ramps' ink) and `voidgarden_glyphs.py` (both styles differ from the lens off, ascii not green and moving, a still with a title,
  live words, a cut, a turn, Motion Still, the composite built from the pick on: the first frame the lens shows draws the full
  composite, and its first draw once compiled builds nothing).

## The next lens, made ahead (`layers/lens.js` `next`, `layers/post.js`)

A lens composite is built per set of styles in force (`tsl/lens-plans.js`), and the plan of the lenses drawn is only
known once their strength is up, so the composite is built and compiled from the pick on. Until it compiles, a pick's
first frames draw the full composite (the same picture, at about half the rate on WebGPU's steady state); the first
shown frame builds no node either way. The director therefore names the next pick a bar early: `lens.next` is a plan of three
numbers (a style's number per slot, -1 none, the same shape as the chain's plan) that is all -1 while no pick is near.
On a bar's start (and on a section's entry) it is written when a slot will start a lens at the following bar: slot 1 at
the end of its rest, or at the end of its run when a lens follows a lens (a count asked for); an extra slot likewise.
The plan holds the styles every slot then draws: the picks, and the lenses still running or fading at that bar.

It asks the pick's own functions, in the step's order (`pickLens`, the count's fallback, the VJ's `fresh`, `pickExtraLens`
with the styles on at that bar as `avoid`), the same seeded streams: no stream of its own, so the prediction is the pick
that then happens, and nothing is kept (`vj.seen` runs only on the real pick). Nothing allocates per frame: it is made
once a bar. The layer's hook (`prepareAhead`) hands `lens.next` to `post.prepareLens` while it names a style, only while a
lens can be drawn (not at the budget's grit step, not with the lens off) and only until the plan is compiled; the cache keeps the entry
as any other (least recently used, never evicted while compiling or drawn last frame), so a plan prepared and not drawn
is freed by the cache's own rules and the live plan is never dropped for the next.

What it cannot know: a section that begins on the pick's own bar (the pick is then made with the new section), the
music's drift across the bar, a forced lens and the VJ's swap (it starts on the VJ's word with no bar before; the plan is
made again after a swap). Steady music: no pick missed over 210 seeds. Moving music (loudness smoothed as the director
does, flatness and flux moving): about 12 % of picks are not the plan named a bar before (the pick reads the energy and
the noisiness as they are at the pick, not as the prediction saw them), and a section that begins on the pick's own bar
misses that bar's pick. A missed plan is a build that is never drawn (it leaves the cache by its own rules), and the
pick draws the full composite until its own composite compiles, as it does without the prediction where a composite
compiles within a bar; on a slower device the real one also waits behind the missed one in the compile queue (one
compile at a time). `node/voidgarden-lens.mjs` counts the misses; `voidgarden_lens.py` (WebGPU) proves the plan named
a bar early is the plan drawn and that its lens composite draws from the first shown frame, against a control that is
never handed the plan, which draws the full one.

## The look lenses: colour split, datamosh, VHS, prism

Four more styles of the lens, after `swirl` in `STYLES` (the old numbers stand): `colorsplit`, `datamosh`, `vhs`,
`prism`. They are picked by the lens director and the VJ's fresh-first memory like any style (the weights are in
`styleWeights`: colour split and datamosh follow the energy, VHS and prism the soft sections), forced by
`?vg-debug=lens:<name>`, and drawn inside any shape. The pure half is `layers/lens-looks.js` (names, numbers,
`prismCopies`, `prismTint`, `moshFx`), the shader `tsl/lens-looks.js`; `tsl/lens.js` has one `styleIf` per look.
Nothing in them reads a clock but the frame's: the picture they draw is live, as every lens.

Cost: in a lens composite (`tsl/lens-plans.js`, WebGPU) `styleIf` writes only the style in force, so the four add nothing
there; the composite is made and compiled a bar before a predicted pick (`lens.next`, above), as for any style. The full composite (WebGL2 always, and on
WebGPU any frame with a hit, a moment or an accent, or while a lens composite compiles) carries every style in its chain,
so it grew by the four looks' branches (about 14 more `tcb` sites and three more reads of the previous picture). That
growth is not measured here; the effects gate compares `make vg-probe` of the base and the tip, both tiers, and the phone
first compile.

- **Colour split**: red, green and blue sampled on three directions 120 degrees apart, starting on the ray out from the
  lens's centre, so the picture splits outward and wider the further from the centre; the beat widens the reach and turns
  the directions. (The older `split` is one line across the lens.) Angles are y up; the uv's y is down, so the offsets
  flip it.
- **Datamosh**: blocks of 22 px, redrawn 5 times a second, hold still (the previous picture at the block's centre, with
  its bloom) with a share that a kick raises; the rest is the previous picture smeared along a seeded direction by how
  much the scene changed (scene against scene, raw). The previous picture is the chain's own half-size copy (`prevTex`),
  kept every frame while the grit step is on and the bisect's `mosh` is not off (it is there for the mosh accent and the
  trails and echo styles, whether or not a datamosh shows). `looks.fx` follows that rule (`moshFx`): with the copy kept
  datamosh reads it (three taps of the half-size copy, one of the scene and one of its bloom); without it (a bisect, or
  the grit step, which draws no lens anyway) it draws one tap of the current frame, displaced, or the block's centre
  where it holds. No `vjfx` rung gates it.
- **VHS**: rows wobble and jitter 24 times a second, a band rolls up through the lens (its position a share of the
  lens's height, so one is in the lens wherever it sits) with its own tear and static, the red and blue bleed sideways from
  the luma, the bottom rows are dragged by the head switch.
- **Prism**: 3 to 6 copies (`prismCopies` of the use's seed, `PRISM.seedMul`), each a step further out along its own
  angle, tinted by a rainbow walked once round the copies (`prismTint`: a channel's weights sum to half the count, so the
  picture keeps its brightness) and a share of the plain picture kept. The shader samples the copies drawn: three always,
  the rest behind a test on the count.

Checks: `node/voidgarden-lens-looks.mjs` (names and words, the picks, Calm and mute, the pure numbers, the datamosh seam,
the source rules) and, in `voidgarden_lens.py`, each look differs from the bare picture and from the others, datamosh with
the kept picture and without it both change the picture and differ from each other, and the lens composite draws each look
as the full composite does; `voidgarden_lens_looks.py` makes datamosh's lens composite ahead on a page of its own.

## The four veils beyond the grain (`tsl/veil.js`)

Each is one row of `SHADERS` and its own numbers (`LEAKS`, `SCANLINES`, `DIRT`, `CORNERS`); the pass, the pick and the
made-ahead rule are the grain's. All four are soft (a veil's alpha is at most 0.45 at its densest pixel) and seeded
(the section's `seed` offsets where the marks sit), so they show in stills.

- `leaks`: warm amber-to-rose glows entering from the left, right and top edges, each wandering slowly along its edge
  on `u.time`, with a little of the palette's second colour in the tint. The glow is round on the screen and its radius
  is a share of the shorter side (`min(res.x, res.y)`), so a portrait phone gets no wash over its width. y is down:
  the top edge is y 0.
- `scanlines`: dark rows every 3 pixels (a whole number of pixels at every size: 6 from 1200 px tall, and so on) and
  one faint wide band rolling down the picture. The band runs from -0.2 to 1.2 of the height, so it is out of sight
  where it wraps. The rows are the pixel row, with no up or down; the band moves toward y 1.
- `dirt`: seeded soft discs on two jittered grids (big and small), faint everywhere and lit where the bloom is bright.
  The colour is the bloom's own, so a light brings the dirt out and a dark picture shows almost none (black without a
  bloom). The discs have no up; the bloom is sampled at `screenUV`.
- `corners`: the palette's pair spilling in from the four corners, the first colour on the left and the second on the
  right, breathing slowly. It is symmetric: no up or down.

`scripts/web-checks/node/voidgarden-veils.mjs` covers the bodies against the real three and TSL: a blended pass of its
own, a forced veil made once and warmed once, a still the same twice with the VJ running, the pick reaching all five
names at one section in three, no clock or random in the bodies.

`voidgarden_veils.py` covers, on both engines:
- each veil's pixels against `veil:none` over the ground and over the grid (each a picture of its own kind), its
  softness, Motion Still, the still's determinism and the pass living only while shown;
- up and down: `leaks` alone over black is brighter in its top rows than its bottom rows, `dirt` over a bloom that is
  white in the top half only lights the top half (and is alike top and bottom with the bloom cut), and `scanlines`'
  band is lower at a later time;
- the swap: the draw after the section change builds no more with the veil made ahead than with none (a bare run), and
  a cold veil builds more. The first-draw times are information; the build counts are the proof.

## Cadence: the glitch family, the grid, the focus (`vj/cadence.js`)

The clean picture is the normal state, so the effects that read as an overlay are bursts on the music and come rarely.
- **The glitch family** is the noisy blocks (the `mosh` accent and the `datamosh` lens), the CRT lines (the `vhs` accent, the
  `crt` and `vhs` lenses, the `scanlines` veil), the `tear` lens and hit and the pixel `sort` (accent and lens). Snare = glitch
  (one job per sound part). A burst (`createBurst`) rises on a snare hit of at least `TUNING.snareMin` and falls under a tenth
  in about 0.4 s; between the hits the family is off. Nothing fires without a snare event, so silence, a pause, a mute, Calm and
  Still show none (a still has no VJ and shows a lens whole, as it always did).
- **Accents** (`layers/post.js`, `createAccents({ cadence })`): `mosh`, `vhs` and `sort` no longer fire on bar starts, peaks
  and section entries (their turns in the family are passed over, the other accents keep theirs; at a section's entry the
  family's next accent that is not a glitch one comes instead, so a drop's entry keeps its accent). They fire on a snare inside
  a window: `createCadence` rolls one on the lenses' grid (every 8th bar counted from the section's entry, the first bar start
  after it included), by part (`TUNING.openChance`: build 0.3, drop 0.45, none in a break or an intro), 2 to 4 bars long, a seeded
  hash of the track and the bar. The `barcode` accent (the side strips) is spaced: after one shows for its 0.6 s the next may come
  `TUNING.barcodeGap` times that later, a seeded draw each (about half the seconds on screen). The cadence's code is in
  `vj/cadence.js`; `layers/post.js` holds only marked hook lines.
- **Lenses** (`layers/lens.js`): a glitch style is picked at `TUNING.lensWeight` of its weight and, while it runs, is drawn
  only at the burst's level (the slot stays on, so the compile plan holds). The flower (`star` shape) is `FLOWER_WEIGHT` of
  its plain weight, the side strips `STRIPS_WEIGHT`. A lens runs on a grid of `GRID_BARS` (8) bars counted from its section's
  entry: it starts on a grid bar, runs 8 bars (16 with a seeded 1 in 4; the toon always 8) and rests whole grid steps, which
  may be none (the next lens then takes over on the bar the last one leaves on); in a build or a drop (a section that mostly has a lens) a pick that is no lens is tried again at
  once (`gridTries`), an intro or a break draws once. A lens that takes over on the bar the last leaves on fades in from nothing. The VJ's lens swap waits for the next grid bar, and a one-bar full-frame lens is the exception. At most two
  lenses at once (one main, one accent). The kaleidoscope and the mirror are `KALEIDO_WEIGHT` (1.5) of their plain weight on a detailed scene, and the lens forms are one outline ([web-voidgarden-lens-forms.md](web-voidgarden-lens-forms.md)); the toon's weight is 0.6 of its plain one. The cover
  lens (`layers/cover-lens.js`) never takes a glitch lens for its shape, and a lens ducked under a moment or hit still holds a
  running cover.
- **Focus** (one main, one accent): a moment, warp or journey is the main thing, so every lens gives way to it; a hit is the
  accent, so the extra lens and the veil give way to it; in a breakdown the veil gives way to the lens (the scene and one
  accent). The `scanlines` veil is picked half as often (`WEIGHTS`) and comes only with the snare (its burst scaled by the Motion
  level in Calm; with Still it is shown whole and steady, as a still shows it). A veil carries no duck into a still. A part's shape: a build
  dims (`V.drain`) and tenses (`V.tension`), a drop releases (the drain falls away), a breakdown drops the extra lenses and
  every glitch window and starts no crazy moment. The conductor offers the `tear` hit at `TUNING.tearChance`.
- Checks: `node/voidgarden-cadence.mjs` (every number above, on the song fixtures: on-screen time, snare sync, shares, grid).

## The film finish and the edge smoothing (`tsl/post.js`)
Both composites carry the finish; the numbers are in `GRADE`, `FINISH` and `AA`.
- **Tone.** The ACES-fitted curve, then a highlight roll-off (a bright colour loses saturation toward white). The post's
  exposure is the director's mix, the music's loudness and a click's flood, times `cue`: the light rig's blackout
  multiplier (`env.exposure`, clamped 0.02 to 3), which `cueOf` lets through only under the word `light:blackout` (the cue
  is 1 otherwise: the sky and the lights play it, the exposure does not; a still or a clip of stills under the word shows the cue starting over every `STILL_BLACKOUT_S`, 2.5 s, since a still has no music to cue it). The sky moods carry no exposure of their own.
- **Grade** (strength `grade`, on the encoded picture, before the lens): the shadows lean toward the palette's second
  colour and the highlights toward a warm white, then the colour is pushed a touch past grey. It keeps each pixel's luma, so it never lights or
  darkens a scene (the light scenes stay under `voidgarden_grade`'s ceiling). The grain weighs most in the mid-tones; the last pass adds it (the edge pass, or SMAA's output), so the grain is
  neither smoothed nor read as edges.
- **Depth of field** (strength `dof`): the mix's `dof` share (a break 1, an intro 0.7, a build and a drop 0, eased)
  times how far the groove's energy is under `FINISH.dofEnergy`, and only while the budget keeps the bloom's second
  octave. Its own half-size pass (scene blurred by each pixel's circle of confusion, which the pass carries in its alpha)
  draws only while the strength is over `REST_EPS` (and once with the chain's first render, so it is compiled then); the
  focus follows the hero's distance, eased. It is in the lean
  composite too, as one branch.
- **Edge smoothing** (`setAa(level)`): the composites always draw into one target (`aaTarget`) and the last pass writes the
  canvas, so crossing a budget rung makes no pipeline (WebGPU keys a pipeline by its target). The edge pass finds the
  edge's direction from second differences of the luma, searches along it both ways for where it ends (`AA.reach`: FXAA
  3.11's quality preset 12, 5 reads out to 20.5 px, the same on both tiers) and reads the pixel again across the edge by
  its distance from the nearer end, or the sub-pixel share if that is more; its contrast limits are 0.0312 (the
  absolute) and 0.125 of the local maximum (a relative one), FXAA 3.11's "visible limit" and "high quality" settings
  (its defaults are 0.0833 and 0.166), so it filters a little more than the defaults. Shed (`fxaa` rung), the pass reads the pixel
  and its four neighbours and skips the search (a uniform is part of the contrast test), then adds the grain. On WebGPU, with the budget's `smaa` rung on, three's SMAA node
  (`bins/svolderd/web/themes/voidgarden/vendor/SMAANode.js`: SMAA 1x as it ships, colour edge detection at threshold 0.1, 8 search steps, no diagonal or corner
  pass, three full-size half-float targets) replaces the edge pass: its edge, weight and blend passes draw into their own
  targets and its output plus the grain goes to the canvas. It is loaded and its four pipelines compiled ahead as soon as the
  tier may use it (`smaaable`: a WebGPU tier, not a phone), whatever the rung says, and drawn only once both its lookup
  textures (inlined in the file as PNGs) have decoded; until then the edge pass draws. Its targets are held at one pixel
  while it does not draw. The ladder's first rung is `smaa` (shed first); a phone and a WebGL2 tier never have it (shed from the
  start, the edge pass stands in), and a phone starts with the edge smoothing shed as well (its rung comes right after
  the lenses'). The budget's `fxaa` rung (after the grit, before the hero) sheds the edge pass (`aaLevelOf`); a frame with no
  budget draws none. `?vg-debug=aa:none|fxaa|smaa` holds the level whatever the budget says. No pass after the edge pass is
  smoothed: the whip blur, the cover lens, the atmosphere's screen pass, the flash and the veil draw after it and stay as they
  come (their edges are analytic ones); the depth haze and the light shafts are in the composite, before all of these (the atmosphere's own screen
  pass draws after the edge pass).
  The bisect names are `fxaa`, `smaa`, `grade` and `dof`.
