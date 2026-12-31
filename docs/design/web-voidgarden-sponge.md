<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the sponge corridor

The tunnel world ([web-voidgarden-tunnel.md](web-voidgarden-tunnel.md)) has two kinds. A visit is the **land tube** (the land's
ring bent into a tube) or the **sponge corridor**: a section carved out of a lattice of Menger sponges, drawn by one full-screen
raymarch pass. The kind is a seeded pick; `?vg-debug=tube:sponge` and `tube:land` force one.

## The kind of a visit

`kindOf(seed)` (`worlds/tunnel-sponge.js`) takes `SHARE` = 0.5 of the seeds. The pick is the sponge only when the budget affords
it (`affords`): not a phone (`(pointer: coarse)`), the backdrop's share of the resolution at 0.5 or more and none of the ladder's
rungs past the backdrop's last share given up (the land's rings at their last step, 0.4, and every rung after: the particles, the post
chain, the hero, the frame's own resolution), a shader to draw it, and no fall-back held. A page paced at 30 is no reason: a weak
desktop has the sponge, at 24 steps. The pick reads the levels the last live frame left (`noteFrame`); a still reads its own budget
(`stillBegin`) and never the live frames or the governor, so a still of a seed is the same whatever was drawn before it. The tunnel's `build` asks `createSponge(...).build`; for a sponge visit the
tube's own build, fill and walls do nothing (the module's `off` adds the land, its `fill` is null, the flight line, the roam's
dims and the seam are the sponge's) and the visit's own dispose puts everything back. A world made ahead keeps its pick for the
real build of that seed.

**The fall-back to the land tube** (`createGovernor`): a median draw cost (the budget's own read, the larger of the CPU's and the GPU's
ms: `noteDrawMs`, fed only while a sponge visit shows; never the frame's `dt`, which is 33 ms on a paced page) over 22 ms for 2 s at the
backdrop's share of 0.6 or less holds the land tube from the next visit, for 300 s; the visit on show is never changed, and the hold never trips twice.

## The pass

`tsl/sponge.js`. One `T.Mesh` of a 2 x 2 quad on the backdrop's camera layer (`BACK_LAYER`), `renderOrder` -1, its vertex stage the
quad's clip position and its fragment stage the ray: from the quad's own xy through the camera's inverse projection and world
matrix (no screen y is read, so both backends agree). Plain scalar and vec4 uniforms only; it exists only while a sponge visit shows.

- **The distance estimate.** A tile is a cube of half-size `TILE * cell` units (the tile repeats); four levels each take the central
  cross out of every cell a third the size of the one before (the cube less crosses). The seeded fold offsets shift the lattices of the deeper
  levels. The lattice turns about the corridor's axis by `twist` radians a unit and slides along it toward the camera with `flow` (`latticeZ`), adding to the flight's speed.
- **The carved section** (`RADIUS` 8 units): round, square, hex or flower, four weights that sum to 1; the wall ripple scales the radius
  by up to 0.12 with the bass. The section is the max of the lattice's distance and the hole's.
- **What a point need not ask.** A level's cross keeps a point at most a third of its own cell from what it leaves, so a level (and all the finer
  ones) is worked out only where the distance so far is under that; in the open corridor, where the hole's distance alone is more than a third of a
  tile, the lattice is not asked for at all. The numbers are the same as with every level (`whole` works them all out, for the checks), for about
  six tenths of the cells.
- **The march.** At most 64 steps (a uniform says how many this tier takes: strong 64 at the share 1, mid 40 from 0.7, weak 24 below;
  written each frame from the budget, so a visit follows the ladder), steps of 0.8 of the estimate, 140 units far. Near misses add a glow; the hit is shaded by a head light, the carved
  level's tint (the visit's wall colours, tsl/tunnel.js `wallTint`; the accent in the deepest cuts), the rim, the ambient occlusion from the step count, the
  kick rings and the fog (`colBase`).
- **Depth.** The pass writes colour and depth: the hit's perspective depth (`viewZToPerspectiveDepth`, the value the depth buffer
  holds on both backends); a miss writes 0.999999, in front of the sky's far plane. So particles, streaks, lenses, the cover, the post
  chain and the air pass (it reads the post chain's scene depth) treat the corridor as geometry. At a backdrop share under 1 the pass
  draws at that share and the prime quad brings its depth back (`tsl/post.js`).

## The visit

`createSponge` keeps the visit's numbers (`visitOf(seed)`): the first form, the cell multiplier (0.8 to 1.5), the twist (0.06 to 0.29 rad
per 10 units) and the three fold offsets (+-0.15), each swung round its value at 0.05 Hz by an amount that grows with the loudness
(`driftAt`: the cell stays in 0.7 to 1.6, the twist in 0 to 0.35, the folds in +-0.2).

- **Sections** (`createSchedule`): the form changes only at a phrase boundary: a `section` event, or the bar start (`beat % 4 === 0`)
  that is a multiple of `GRID_BARS` bars counted from the section's entry (the lens's and the slab's grid: bar starts 1, 9, 17, counting again at each `section` event). There, with chance 0.5, it morphs to another form (never the one it is on) over 1 or 2 bars (the
  tempo's bars). No events, silence, mute, pause and Still hold the form; `spongeform:<name>` holds one form for the visit.
- **Kick rings** (`createRings`): one light ring per `kick` event, at most 3 alive, each 1.2 s, travelling ahead at 34 units a second.
  None at Still, and none (and the live ones end at once) while silent, muted or paused. The wall ripple follows the same rule.
- **Speed**: the lattice flows toward the camera along the corridor at (2 + 6 x energy) units a second times the tempo over 120 (held to 0.7 to 1.5), so 1.4 to 12 units a second, scaled by the Motion level.
- **The camera**: the flight is the tunnel's flight line (`tubePath`); the seam's `tube` is `SPONGE_TUBE` (a 5.2 x 4.2 roam, `holdX` 3),
  so the camera's roam stays well inside the corridor's least section (the flower's valley, 0.64 of the radius, less the ripple). The axis
  follows the camera as the land tube's does; the seam's floor is a virtual one under the axis.
- **Cost**: the mesh exists only for a sponge visit; the rest and the land tube are untouched. `probe()` reports the form weights,
  the drift, the rings, the ripple, the steps and the share in use.

## The opening of the cave mouth

The `approach` journey flies into a hillside's opening (`worlds/cave-mouth.js`). The tunnel made ahead publishes its kind and first
form (`UPCOMING`); while the hillside is hidden or just appearing, the opening is cut again in that form (a square, a hexagon or a
flower: `rimAt` with `shape.form`) and the bore shows Menger cells (a carpet of square holes at three scales, three projections by the
face's normal, the accent's glow in the holes). A land-tube visit leaves the round opening and `cells` 0, so its picture is as it was.
The take ends the way in inside the corridor; the compile made ahead means no node build and no pipeline at the take.

## Words

`tube:sponge`, `tube:land` (the kind), `spongeform:round|square|hex|flower` (one form; the sponge), `spongecell:small|large` (the visit's cell
multiplier at 0.8 or 1.5, the ends of the drift's band; the sponge).

## Numbers the user never chose

Each is my number, your call: `SHARE` 0.5 (Q3), the fall-back's 22 ms / 2 s / 300 s / 0.6 (Q4), steps 64 / 40 / 24 and the least share 0.5
(Q5), the morph's chance 0.5 over 1 or 2 bars (Q6), the ring's 3 alive, 1.2 s and the ripple's 0.12 (Q7), `RADIUS` 8, the tile's half-size
3 units times the cell, the 34 units a second of a ring and the lattice's 1.4 to 12 units a second of flow.

## Proofs

`node/voidgarden-sponge.mjs` (the kind's share and words, the tiers' steps read live and the ladder driven rung by rung, a still's own pick, the meshes' disposal, the corridor clear of the camera's reach, the fall-back's decisions, the visit's numbers and their
drift, the sections' boundaries on the lens's grid, the rings and ripple at Still and in silence, the camera link, the module's hook, the opening's forms,
nothing per step allocating), `node/voidgarden-cave-mouth.mjs` (the camera inside a sponge opening), `voidgarden_sponge.py` (the
corridor draws on both engines and tiers, differs from the land tube, writes depth that hides a quad behind its walls, four forms),
`voidgarden_sponge.py` also holds the ladder's rungs (64, 40 and 24 steps, no hole, the land tube past the last share), a still's own pick and
seven visits that leave the renderer's render objects as the first left them. `voidgarden_cave_mouth.py` (the take into a sponge opening) and `voidgarden_prepare_pipelines.py` (the world-take cell: no pipeline of the
sponge's pass made twice).
