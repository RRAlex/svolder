<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the camera, the river and the land

The parts of [web-voidgarden.md](web-voidgarden.md) that make the flight change with each song: the
camera's shots, the river's own light and the land's types and drift.

**The camera's shots** (`motion.js`). Each section takes a shot from the seed and the music: a low
**skim**, a high **aerial** (60 units at the most), an **orbit** round the hero, a **dolly** in, a
**roll**, a side **track**, a **crane** (from near the ground up, the lens narrowing), a **spiral** (a
climbing turn round the hero that widens as it rises), a **handheld** (a small fast tremor of the view), a
low **chase** beside the flight line, a **dutch** (a held tilt of the horizon), a **race** (low and fast along
the line, the speed ramping up over the shot, fully on a drop, the lens opening with it) and a **slalom** (a
weave to either side along the line, leaning to the lower ground ahead, the camera banking into each turn).
A build or a drop favours the race (`rush`); `shot:race` and `shot:slalom` keep either on. A song has its own character from its seed (`songOf`: height, pace, field of
view, orbit span, how often a drop is cut), so altitude runs about 1 to 60 and speed 0.3 to 2.2 times
the loudness's own. A shot ends on a section change or when the music (loudness and flux over scene
time) has given it a seeded amount, never on a clock. On Full only, a drop is cut now and then (whip-pan,
snap to top-down, field-of-view punch, barrel roll, zoom-through, reverse: the view snaps round to look back
at the hero from beyond it, then eases to the flight). The shot's turn, shift and push join the drag's swing: the drag and
a cut shrink at once where the clearance would be lost, the shot's share at a finite rate, the view stays
under 85 degrees down, and the pivot is the hero's distance. Calm shows half a shot, Still none.
`u.shock` is the camera's shake. `node/voidgarden-camera.mjs` proves it.

**The lens** (`motion.js`). The field of view follows the song's part (the VJ's, else the section): a drop opens
to a wide band, 90 to 110 degrees (the shot's own number in it, from a stream of its own so the shots keep
theirs), a break closes to a telephoto of 25 to 35, both eased (about 2 s) and by the Motion level's share
(Calm half, Still none). On a strong beat (every fourth, and a peak) the lens breathes 2 to 4 degrees, at Full
only. Now and then (3 shots in 10, at a seeded point of the shot's music) a **vertigo** runs for about a bar of
the tempo: the camera dollies in (or out) by 30 to 42 % of its distance to the hero while the lens opens
(closes) by the same ratio, so the sphere keeps its size and the background stretches; it eases back over
the next bar and a half. The dolly rides the swing, so a clearance that cuts it short cuts the lens' move
with it. The lens is clamped to 14 to 120 degrees whatever adds to it in the rig (a punch, the shake, a tall
screen), which the lens and hole maths read (`layers/objects.js`); a journey and the timewarp punch widen the lens
after the rig, so `aimCamera` in `layers.js` clamps the camera's final lens to 120 too.

**The tunnel camera** (the seam's `tube`, set by `worlds/tunnel.js`). Inside a tube only the shots that look down
it apply (`TUBE_SHOTS`: no aerial, crane, spiral or orbit; the cuts that turn the view, the whip, the
top-down and the reverse, are left out). The camera roams the cross-section: a slow orbit round the axis (a
radius that breathes), a side drift and a swoop toward the walls and the ceiling on a peak, up to 44 % of
the half width and 50 % of the half height; the Motion level's share of it. It sits on the axis on average
(the tube's axis follows the flight's height, not the roam: `seam.roamY` is what it leaves out) and looks at a
point down the tube leaning 40 % of the way after the camera's offset, so the view stays within about 30
degrees of the axis. The flight holds a mid height there (the tube follows it; a shot's altitude only matters
on leaving) and the roam's lift fades over a second or two after a tube. The hero floats on the axis' height there.

**The sphere's presence** (`layers/hero.js`). Each section draws from the seed whether the sphere is there (half of
them it is away; Calm a quarter), where it stands (centred in about half, else off to a side or up and
down) and how far (small and far in 3 sections in 10). It fades out and in over a few seconds and never
pops; a still, a probe, Still and reduced motion show it whole and centred. In every frame the disc is
kept inside the frame: the body shrinks as it nears an edge and is gone by the time its centre leaves it,
so it is never cut. `ctx.hero.hs` carries the shrink; the layer draws nothing under 2 % of it.

**The river's light** (`layers/river-pulse.js` is the pure part, `layers/river.js` draws it). The water's
own light moves with the music: a pulse on each beat, in the colour of its band (the kick's bass in the
palette's second colour, the snare's mids between the two, the hat's highs cooled toward white), laid out by
one of eight patterns the song picks for each section from its seed and how noisy and dense the music reads:
*chase* (a front runs off down the river), *strobe* (three bars of light flash in place ahead of the flight),
*spread* (one solid ring opens from the river's centre, 40 units ahead of the camera, nearer than the marks' beat lights) and *ripples* (a train of rings, as close together as the flux asks, opens from the
sphere's reflection on the water; the rings run about 110 units out, twice the first look's reach, and fade out along the way rather than stop). Four more: *wave* (one broad slow front a beat, for a quiet water), *converge* (fronts start far ahead and run back toward the camera, for a build), *scatter* (two solid rings a beat at seeded spots ahead, for a noisy drop) and *heartbeat* (one big slow solid ring on the bass beats only). While the light rig's laser cue runs (`ctx.lightRig().cue`), every beat is three thin fast fronts staggered along the river whatever the pattern. A section's entry asks the pick again; nothing is on a bar clock. The
flux sets the ripples' density. The pool is eight pulses; the budget's water steps shed it (four at 0.5,
none at 0), and a Calm level has no strobe, half the strength and a slower front. With no director's events
(a still) the beats are the scene's 120 a minute replayed from the time, so a seed and a time give the same
pulses. The marks layer's beat lights float on this water as points; the pulses are the water's surface
light, so the two do not double. `?vg-debug=river:chase|strobe|spread|ripples|wave|converge|scatter|heartbeat` keeps one pattern on; the readout always names the pattern in force (`river <pattern>`).

**Land types and the drift** (`layers/land.js`, `land-morph.js`). Each world has a land type from the
seed (its own stream, so archetypes and trees are unchanged): plain, dunes, terraces, canyon, ice
shelves, floating islands (tall plateaus; a height field has no underside), blocks, and the colour-only
art modes wireframe, contour lines and glyph field. Eight cell types (`layers/land-types.js`) swap in for
38 % of the picks from a stream and bag of their own (`createTerrain(seed, { newTypes: false })` is the
ten-type draw, which the kept worlds equal): crater field, crystal, coral, lava fields, salt flats, stepped
city grid, voxel and ribbon ridges. One gated block in the height shader serves all eight: a jittered
cell grid (size by the type's weight, one feature per cell: bowl, cone, dome, plates, pan, block, column)
plus a warped sine ridge, seven lattice hashes and one noise sample, with the weights per world in two
vec4s the cache picks per tile row. No cell stands within 10 units of the flight line (the camera's; the
channel may lie off it on the offset and away forms); they fade in by 22 (`CELL_CLEAR`). Crystal and
coral press the land toward a low floor, as lava and salt do; lava glows in its cracks and salt lies
off-white (the colour's blend, no texture), and in a cell world the occlusion measures the height over
the low floor, not over the relief the cells press away. Only the cache's height drawings carry the
block, in a second variant a level takes while one of its four worlds has a cell type (both compiled when
the land is built; a level's texel is a uniform, so the five levels share one program per drawing); the rings'
low-octave height (the occlusion's reference) and the cloud sea read
`height(3, { cells: false })`. The cache keys its tiles on the terrain's chain (`key`: seed and options).
Ten archetypes are drawn by the bag as before; six more rows of the same terms (twin rivers, tablelands,
lake district, badlands, sea cliffs, needle range) swap in for 6 in 16 worlds from a stream of their own
(`newTypes: false` draws neither). Within
a world the height field drifts on four knobs (ridges, flood, terrace steps, slide): a new section or the
director's morph event draws a target from the song's lean (the seed) times what the section asks, and
the knobs follow over 12 s. The mirror and
shader read them rounded to 1/32, up to 4 quanta a step, one step per 1.2 s, only when the terrain cache
has redrawn the last step and the budget has not thinned the rings; stale tiles keep their place and are
redrawn nearest first, 8 a frame. The walls take a palette hue per section; `u.cross` lays a river mist.
`?vg-debug=land:<type>` keeps one type, `arch:<name>` one of the sixteen archetypes in every world
(valley, canyon, delta, archipelago, mesas, coast, gorge, spires, highlands, fjord, twins, tablelands,
lakes, badlands, cliffs, needles), `morph:1` runs the drift fast.

[Back to the theme](web-voidgarden.md).
