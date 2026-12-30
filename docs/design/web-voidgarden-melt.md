# Void Garden: the ground that turns liquid

On a drop the ground melts for some bars and then sets again. It is a state of the land's own material, not a second mesh. A visit
with a city (`ctx.city`) never melts: its towers stand on solid ground. No liquid blobs are over molten ground: while a melt waits
only for its bar line (`ctx.melt.coming`) a cluster that is up goes under within a second, the melt begins on the first bar line after
it is gone (`ctx.liquid.age`), and none rises until the ground has set. `node/voidgarden-shared-visits.mjs` runs 200 visits with the
three effects and holds it at every step.

## When

`layers/melt-plan.js` holds the clock. A drop is taken from the director's warning (`pending: drop`), as the scene clock takes it, so
the melt starts on the next downbeat; a drop that comes without a warning (a lift, or the late event) starts it at once, and a warning
that passes counts for nothing. It melts with a chance of 0.6 when the drop before it did not (the memory outlives the scene; a new
track clears it). A big drop (energy 0.75 and over) melts everything and ends on a line of eight bars of the section's grid, six or
more on; a small one melts a patch and ends on a line of four. The end never passes the bar the scene may change at (`V.sceneLeft`,
`vj/scenes.js`); with less than six (three) bars left, under a warp or journey, or while the variants compile, the drop waits up to
six bars. A transition that starts over a running melt, or a spent `vjfx` rung, sets it within one bar. A breakdown sets it early. It
holds (moves nothing) while paused, muted, silent or at Still, and the land as bars waits for it to set.

Over the real director and VJ on 70 synthetic songs, 39 % of the drops melt in the ground world (158 of 162 set in full, 4 hurried
under a transition) and 6 % across all worlds, most drops falling in other worlds.

## What moves

The height is one function `M(x, z, h)` of the place and the land's own height `h`: behind a front that runs out from a centre ahead
of the camera, the ground goes to `0.7 + 0.4 h / (1 + h / 12)` (tall walls come down furthest) plus two slow swells (rings, straight
swells or a spiral, picked per melt) and a ring for each kick. Then a crust spreads from the same centre and the ground sets into its
own shape.

- The flora rides in its shaders: each instance moves by `M(x, z, foot) - foot`.
- What the CPU places rides through `ctx.melt.lift(x, z, h)`: the beacons (body, lamps, beams, reflections), a standing centre piece,
  and what stands on the land among the objects (those placed by the bank, the searchlights' lamps and mirror-ball spots, the road,
  televisions and lamps) and the marks (the bar numeral, the horizon text, the title's letters on the land, the level meters, the
  fireflies). Each keeps the height of the solid ground under it and adds `lift(foot) - foot` every step, so it goes back to the same
  place once set; a long flat text takes the highest of a few places under it. What flies or hangs in the sky stays.
  A layer that puts something on the land does the same.
- The water and its shore (heights under 0.1, fully liquid from 1.0) stay, so the river's banks do not move.

## How it looks

The surface is smooth (the near detail normal and most of the land's slope fade out): it mirrors the sky with long streaks in the
cover's pair, the land's contours drawn out into flow lines (none where they would pack), a lit lip at the
front and a cracked crust where it sets. Under the blacklight air and the neon-edge lens, which trace every edge, the patches and lines are drawn together.
Three finishes (chrome, ink, magma) and the wave's length, height and place are picked from
the seed for each melt.

## Cost and compile

While solid the land's graph is what it was, and nothing is added to the first load. The variants (the three rings, and one for each
flora draw) are made and compiled ahead, the first time the next drop is one that melts; a melt waits for them. `tsl/melt.js` adds one
uniform array (the rings of the kicks) and no texture.

## Debug words

`?vg-debug=melt:on` melts at every chance, `melt:small` a patch, `melt:<0..1>` holds that share of a big melt (stills).
