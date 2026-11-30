<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the camera, the river and the land

The parts of [web-voidgarden.md](web-voidgarden.md) that make the flight change with each song: the
camera's shots, the river's own light and the land's types and drift.

**The camera's shots** (`motion.js`). Each section takes a shot from the seed and the music: a low
**skim**, a high **aerial** (60 units at the most), an **orbit** round the hero, a **dolly** in, a
**roll**, a side **track**. A song has its own character from its seed (`songOf`: height, pace, field of
view, orbit span, how often a drop is cut), so altitude runs about 1 to 60 and speed 0.3 to 2.2 times
the loudness's own. A shot ends on a section change or when the music (loudness and flux over scene
time) has given it a seeded amount, never on a clock. On Full only, a drop is cut now and then (whip-pan,
snap to top-down, field-of-view punch). The shot's turn, shift and push join the drag's swing: the drag and
a cut shrink at once where the clearance would be lost, the shot's share at a finite rate, the view stays
under 85 degrees down, and the pivot is the hero's distance. Calm shows half a shot, Still none.
`u.shock` is the camera's shake. `node/voidgarden-camera.mjs` proves it.

**The river's light** (`layers/river-pulse.js` is the pure part, `layers/river.js` draws it). The water's
own light moves with the music: a pulse on each beat, in the colour of its band (the kick's bass in the
palette's second colour, the snare's mids between the two, the hat's highs cooled toward white), laid out by
one of four patterns the song picks for each section from its seed and how noisy and dense the music reads:
*chase* (a front runs off down the river), *strobe* (three bars of light flash in place ahead of the flight),
*spread* (one solid ring opens from the river's centre, 40 units ahead of the camera, nearer than the marks' beat lights) and *ripples* (a train of rings, as close together as the flux asks, opens from the
sphere's reflection on the water; the rings run about 110 units out, twice the first look's reach, and fade out along the way rather than stop). A section's entry asks the pick again; nothing is on a bar clock. The
flux sets the ripples' density. The pool is eight pulses; the budget's water steps shed it (four at 0.5,
none at 0), and a Calm level has no strobe, half the strength and a slower front. With no director's events
(a still) the beats are the scene's 120 a minute replayed from the time, so a seed and a time give the same
pulses. The marks layer's beat lights float on this water as points; the pulses are the water's surface
light, so the two do not double. `?vg-debug=river:chase|strobe|spread|ripples` keeps one pattern on; the readout always names the pattern in force (`river <pattern>`).

**Land types and the drift** (`layers/land.js`, `land-morph.js`). Each world has a land type from the
seed (its own stream, so archetypes and trees are unchanged): plain, dunes, terraces, canyon, ice
shelves, floating islands (tall plateaus; a height field has no underside), blocks, and the colour-only
art modes wireframe, contour lines and glyph field. Within a world the height field drifts on four knobs
(ridges, flood, terrace steps, slide): a new section or the director's morph event draws a target from
the song's lean (the seed) times what the section asks, and the knobs follow over 12 s. The mirror and
shader read them rounded to 1/32, up to 4 quanta a step, one step per 1.2 s, only when the terrain cache
has redrawn the last step and the budget has not thinned the rings; stale tiles keep their place and are
redrawn nearest first, 8 a frame. The walls take a palette hue per section; `u.cross` lays a river mist.
`?vg-debug=land:<type>` keeps one type, `morph:1` runs the drift fast.

[Back to the theme](web-voidgarden.md).
