# Void Garden: the ground that folds up

Through a build the country ahead of the camera hinges up round a wide arc: the horizon lifts, the land stands as a wall with its
river, trees and streets of light, and by the last bars the city hangs upside down over the camera. The windows go out in the last beat
before the drop; the drop snaps the land flat in about a quarter of a second, every window lights and a wave runs out through the ground.

## When

`layers/fold-plan.js` is the plan (pure). A visit is drawn by its seed (`foldDraw`) and must be able to: the ground world with a city,
no liquid blobs in it (`pickLiquid`), a land low enough round the flight not to meet itself and dry enough to carry a town (`landFolds`),
not a phone. About one city visit in six folds. The city of such a visit is denser (`city.grand`: every tower stands on a street
plan, `STREETS` and `BLOCKS` in `layers/city-plan.js`, instead of in the layout's own places).

The clock begins on a downbeat in the first bars of a build, when the scene has at least `FOLD.room` bars left, no other section is
coming, no warp, journey, moment or drift runs, and the bent copies are on. It is up in eight bars, each beat heaving it on, and then
sways a little until the drop. A drop heard coming (`pending: drop`) puts the windows out and falls on the next downbeat; one that comes
without a warning snaps at once. A build that ends without a drop lays the land down over two bars; silence, a pause or anything that
takes its means away does so in seconds, a new scene leaves it flat at once, and after a hidden tab it goes on from where it stood.

Few scenes hear a build. In one that does not, the land begins to rise on a phrase line (eight bars, `V.sceneGrid`), once a visit, when the
visit is `FOLD.settles` bars old and the song just goes on, and eight bars later (counted on the beat clock: the phrase's own count now and
then misses a bar) it falls as if a drop had come, with its light and its wave. A build that begins meanwhile keeps it up for its own
drop, and a breakdown lays it down. So the land folds in about two of three visits that can.

While a fold is up and for eight bars after its drop the scene stays (`keep`, read by `vj/conductor.js`): that drop is played by the
ground, not by a change of world. The scene's last bar still ends it. Lenses and glitches keep off the picture until the land is down.

Calm raises a wall (`FOLD.calm`) and lays it down softly, without the snap, the wave or the throw of the camera. Still has none.

## One bend, one place

The land is a sheet that leaves the level `FOLD.hinge` units ahead of the camera, follows an arc of `FOLD.radius` through the angle
`turn` and goes straight on. A point's height stands on the sheet's normal. `foldPoint` and `foldMatrix` are the CPU's side,
`tsl/fold.js` the shaders'. A layer does not know of it: a bent material is a copy of the layer's own with a context that replaces two of
three's nodes, the model-view matrix (the point moves with the sheet) and the camera's place (the camera as the flat land under the point
sees it, which keeps fog, rims, mirrors and line widths right). What stands on the land is listed once, in `ctx.riders` or
`ctx.standing` (`{ mesh, at }`, `at` the place an instance stands on when it must keep its shape): a new layer on the land adds itself
there. The centre piece and its swarm are moved whole by the CPU (`{ group }`). Objects that fly over 34 units up stay in the sky.

In such a visit the land also wears streets (paving, asphalt that mirrors the sky at a low look, lamps and cars, bridges and lights on
the water by its banks), painted in the land's own shading and filtered over the pixel. Seen from above a city is dark roofs with light
between them, so the wide streets fill their canyons with light and the roofs and crowns are turned down. The lifted land hangs in air
lit by the town (`haze`): a band of light low on the wall, against which the near towers stand, and dark toward the zenith; what is near
is clear of it. The trees take the same air. Under a look that traces every edge the fine marks of the ground go. The bed under
the water lies a little lower, so the two sheets never fight. The light shafts fade as the standing land covers the sun (`skyShut`).

## Cost and compile

A visit without a fold makes, holds and pays nothing, and nothing is added to the first load. In a visit that folds the copies are
compiled beside the frame once the scene has settled (what comes into sight meanwhile gets its own too) and put on while the land is flat,
so no program is made during a fold; the scene's end lets them go.
They add no texture, no binding and at most 224 bytes of uniforms each (what is solid also carries the palette, for the air it
hangs in). No step of a desktop's budget sheds it: standing, it hides the sky and drops the
reflections, and a folding city's towers are reflected only where water lies before them (`overWater`), so it costs about what the
city it stands for costs.

## Words and proofs

`?vg-debug=fold:on` folds every city visit that can, at each build or on a phrase line (and gives the ground its city), `fold:off` never, `fold:<0..1>` holds
that share of the angle (stills). `node/voidgarden-fold.mjs` and `voidgarden_fold.py`.
