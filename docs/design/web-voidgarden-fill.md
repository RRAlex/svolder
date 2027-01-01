<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the fill of the non-ground worlds

The sky, space, underwater, tunnel, grid and data worlds are filled by one shared kit with three layers: surfaces that
change along the flight (a visit is never one pattern), set pieces of the world placed along the flight line, and life
that moves with the music. A world lane fills its layers by adding one file, `worlds/fill/<world>.js`, and the few
lines of its own world that read them; the kit, the placer and the schedule are not touched. The theme's page is
[web-voidgarden.md](web-voidgarden.md), the worlds are in [web-voidgarden-worlds.md](web-voidgarden-worlds.md), the
checks in [web-voidgarden-checks.md](web-voidgarden-checks.md).

## The contract a world fills

A world module has a property `fill`: a spec registered with `registerFill(world, spec)` (`worlds/fill.js`) in
`worlds/fill/<world>.js`, which the world module imports and exposes (`fill`), or `null` (the ground has none).

```js
registerFill('tunnel', {
  surfaces: { carved: (ctx, uvw) => colour },        // TSL functions, in the order of the schedule's indices
  pieces: { chamber: { geometry, material, weight, radius, size, reach, arc, mirror, place, spin, anchor, extras, debugOnly } },
  life: [() => ({ name, build(ctx, seed, kit), attach(ctx, kit), update(ctx, frame, kit), dispose(ctx) })],
  window: { ahead: 384, behind: 96 },                // optional: how far along the flight pieces are placed
  scheduleWord: 'tour',                              // optional: a surface word that runs the schedule (a test word)
});
```

- **surfaces.** Each is a function `(ctx, uvw) -> vec3 colour`, shown in the world's own colour hook: `uvw` is whatever
  that hook hands (the tunnel gives `{ zc, sc, ang, round, pulse, lamp, tint }`; `zc` must be the pixel's world z).
  Surfaces are colour plus, if a world wants, a vertex or shape part: that part reads the run on show from
  `ctx.fill.uniforms()` (`{ edge, a, b, c, edge2 }`) or, in JS, `ctx.fill.surface` (`{ a, b, c, mix, edge, edge2 }`), and the
  names from `surfaceNames(world)`. `a` is the run on show (to `edge`), `b` the next run (to `edge2`) and `c` the one after it: a
  world that sees far (the sky) blends three, any other reads `a`, `b` and `edge` and draws what it drew before. The shared land shader gets no branch: the blend lives in the world's own hook.
- **The blend and the wiring.** `blendSurfaces(ctx, spec, { a, b }, uvw)` (`worlds/fill-kit.js`) draws surface `a` before
  the run's end `edge` and `b` after it, blended per pixel over `BLEND` units by the pixel's distance along the flight, so
  the next surface is seen coming down the tube. `a` and `b` are constants of the graph: a world's material holds only
  the two surfaces of the pair on show, never every surface, and each is evaluated only where it shows (equal indices are
  one surface). A world wires it in its `build`: `ctx.world.fillWire = { colour(a, b) -> hook }`, each pair's hook made
  once through `ctx.fill.hookFor(key, make)` (the land takes a hook by identity; the kit keeps the last six), and
  `ctx.world.colour = colour(first.a, first.b)` with `first = ctx.fill.initialPair(world, seed)`. When the camera has
  passed a boundary the kit sets `ctx.world.colour = fillWire.colour(a, b)` and calls `ctx.land.applyWorld()`; one run
  ahead it has warmed the next pair's material on the land (compiled on a scratch scene), so the change only takes it. That warm starts at a quiet point: not within the first `LINGER_FRAMES` + 1 updates of a world
  (the first draws of a taken world, while its scratch twin's resources linger), and not before half a bar of flight, unless the
  run has been cut short (its boundary is then close). The land holds one warmed set, which the world made ahead also uses, so: the warm-up is tried every frame until it
  lands and waits while a world is made ahead; the swap waits while a world is made ahead or another pair's compile runs (it takes the
  set of its own pair even while that compiles; the pair on show keeps its boundary, past it that pair shows the run on show, so nothing wrong is drawn); the runtime
  frees the pair's set after its compile, never under it (`ctx.fill.warmDone`, `ctx.fill.warmLost()`). The swap takes
  the warmed set only if the pair's hook keeps its identity from warm-up to swap: the kit's table of six (and the tsl
  `colourWith` table of six) hold at most two requests a run, so a world asks for no more than the pair on show and the
  next one.
- **Today's per-visit styles.** A world's existing per-visit style (the tunnel's rings, hex, veins, data; the grid's
  four lattices; the data world's three; the sea's moods) becomes a registered surface, its code moving into the world's
  own tsl file, and the old style word forces that surface. A visit starts on its first run, which is its first style.
  A world with two or more surfaces wires the blend in play; the tunnel does, except under `fill:off`, which keeps the old palette pick.
- **pieces.** One instanced draw per kind. `geometry(T)` and `material(ctx)` make new resources on every call (a world
  made ahead and the live one each build their own); the kit frees every geometry, material and mesh under the fill's
  root (a life's included), never a texture a material points at, and never a resource the live build also holds.
  `weight` is the odds against the other kinds, `radius` the geometry's half size at scale 1, `size` the scale range,
  `reach` the extra distance past the clearance, `arc` the angles round the flight line a piece may take (0 right, pi/2
  up). `mirror: true` (opt-in) puts about half of the kind's placements at the mirrored angle (pi minus the drawn one: the
  other side of the flight line), chosen by an extra seeded draw taken after the others, so a kind that stands on one side
  of the line (`arc` is one range per kind) can stand on both, and a kind without `mirror` is placed exactly as before.
  `place: 'around'` puts the piece on the line (x = y = 0: gates, arches, catwalks, rooms; the geometry keeps its own
  opening of at least `CLEAR` for the camera), `'side'` (default) off it. `spin: false` keeps it facing the flight
  (author it facing -z). `anchor`: `'camera'` (default, the camera's height at the cell's placement, the roam taken off; it includes the groove's
  bob and a journey's climb of that moment, and a piece keeps its height), `'line'` (the flight's own height at the piece's z) or `'floor'` (the world's floor under it: `floorAt`, else the land's height). `extras: true` draws
  the kind only while the world's effects (`wfx`) are on. A build made ahead with `wfx` on, or built cold, holds the extras from
  the start, before the lives' `build`, so a life sees them. A fill made ahead with `wfx` off (the frame's budget says so)
  holds no mesh of them (its slot in `kit.view.names` stays, the mesh is absent), and when `wfx`
  comes on later the kit builds the extras on a scratch scene, compiles them there (empty, `count` 0, never `visible = false`,
  which a compile skips) and takes them into the scene when the compile settles, a few frames on: no drawn frame compiles. A late mesh is not seen by a life's `build`: a life that tags the fill's meshes (a render layer) must tag such a mesh when it arrives (in its `update`). The late build starts after the lingering frames, like the next pair's warm. `debugOnly` keeps a kind out of play unless `piece:<name>`
  forces it. Vary a piece per instance from its world position in the shader, never from `instanceIndex`: the pool is
  packed, so the index changes as the window moves and a variation keyed on it flickers.
- **The window.** Cells are placed from `ahead` units in front of the camera (toward -z) to `behind` units behind it, at
  most 16 cells (`CELL` 48), default 384 and 96: the view's far plane is 400, so nothing appears inside the view. A
  world with a nearer far end sets `window`; a material fades a piece out toward its far end by the distance to the
  camera (as the tunnel's walls fade into the dark), so it comes in without a pop.
- **life.** Factories, because a world made ahead and the live one each build their own. A life with `extras: true` draws only
  with the world effects on (the data world's packets and cursors: their mesh count is 0 without them): a build made with
  them off does not build it, and when they come on the kit builds it like a late extras kind, under a scratch `kit.root`
  compiled on a scratch scene, then moves its objects into the root and calls `attach`. `build(ctx, seed, kit)` only
  makes objects under `kit.root`: it may run on a scratch stage, so it sets no hook and touches no live object. Hooks
  are set in `attach(ctx, kit)` (the live context, after the world's own build, called on both the cold and the taken
  path) or in `update(ctx, frame, kit)`, and undone in `dispose(ctx)`. The kit frees everything under `kit.root`; a
  life frees no GPU resource itself. `update` gets the live context every frame, reads the feed (`frame.events`,
  `frame.u`), and moves at the Motion level (`frameLevel(frame)`): seeded content still shows and moves at that
  level at Calm and holds still at Still. `kit.view` is a read-only view of the placed window: `names`, `kind` (an index
  into `names` per slot, -1 none), `cell`, `at` (x, y, z, spin, scale per slot), `slots`, and `lo`, `hi` (the window's cells; a slot whose cell is outside them is no longer in the window), for a life that needs to
  know where the pieces stand.
- **objects.** The ground's objects a world shows are set by `WORLD_PREFERS` and `KIND_WORLDS` in
  `layers/objects-plan.js`; the fill has no field for them. A lane that needs more tunes those tables.

Hooks a module sets are set by assignment on the context it is given, never through a method that reaches the live
object (a world made ahead builds on a scratch stage; a method on the stage's land would hook the live land).

## The schedule (`runAt`, `surfaceAt`, pure; the run's end in the kit)

Along the flight a block of 12 bars (`BAR_Z` = 64 units a bar) is cut into runs of 2 to 6 bars by one of twelve seeded
patterns; a run's surface is the next slot of a seeded shuffle of the world's surfaces, so no 12 bars hold one surface
(with two or more registered). `runAt(seed, world, u, section, out) -> { a, b, end }` is the run `u` is in, the next
run's surface and where the run ends; `surfaceAt(seed, world, z, section, out) -> { a, b, mix }` is the same by distance
alone, blended over `BLEND` (24) units across a boundary. `section` salts a block: a number, or `(block) => number`; the
kit fixes it per block the first time the block is read, so a new section never changes a block on show.

Distance is not music, so the kit ends a run early: at a section change (`director.sections`), or after a time cap of
14 to 24 s (seeded) at the flight's own speed, whichever comes first, it moves the boundary to `CUT_AHEAD` (160) units in
front of the camera (the boundary moves there at `CUT_SPEED` (80) units a second, not in one frame: `edge` and `edge2` ease
together, and the run on show is the one the eased boundary is in, so a pixel at a fixed z never changes surface in a frame),
so a Calm or slow visit changes as often as a fast one (a node case flies 10 minutes at the slowest
speeds). The visit starts on its first run wherever the camera is (so a still shows the same pair). A world with no fill,
or one surface, gets one run.

## The placer (`placePieces`, `fillCell`, pure)

The flight is cut into cells of `CELL` (48) units. A cell holds none or one piece; the odds are 0.2 + 0.7 density, the
draws are taken in a fixed order from the seed, the world and the cell, so a piece never moves with the window asked
for or with the odds. `z` lies inside the cell; `x` and `y` are offsets from the flight line, at least `CLEAR` (12) plus
the piece's own size from it (a `place: 'around'` piece is on the line). The kind is picked by weight among the kinds in
play. `densityOf(loud, energy)` is how full the music asks the world to be (0.15 to 1): the kit reads it from the feed
(`frame.u.loud`, the director's energy), follows it with a short lag, and fixes it into a cell when the cell comes into
the window. In a still the fixed scope window sets it, so a still shows the same pieces.

## The kit (`worlds/fill-kit.js`)

The world runtime (`createWorldRuntime`) owns one kit per mount and puts it on the context as `ctx.fill`; the world
modules reach it there.

- **Build when picked.** `build(module, seed, prepared)` makes the live fill for the world picked: its instanced
  meshes (one per kind in play, 16 slots each, sized once) and its life modules. A fill with nothing to draw puts nothing
  in the scene. The runtime then calls `attach()` after the world's own build.
- **Made ahead.** `prepare(module, seed, frame, stage)` builds the next world's fill on the scratch stage beside the
  world on show, with the window of the world's first frame placed so the compile sees the pieces it will draw. A take
  adopts it: the runtime's `build` hands the prepared record over before it frees what was not taken, the root moves to
  the live scene, nothing is built, and the window is placed again for the live camera (a fresh build's picture). A
  dropped one frees its lives at once (on its stage) and everything under its root late, with the world's, once the
  compile that reads them has settled (`keepAlive`); a taken one frees nothing.
- **Per frame.** `update(frame)` runs before the world's update (a world reads this frame's run): the schedule (the
  run's end, a cut, the pair's change and its warm), then the window (a piece is placed on the floor of the surfaces on
  show this frame, and a `floor` piece already placed is set on the floor again when they change), then the lives. The run
  on show never steps back (a rewind keeps the far surfaces). Nothing allocates in a step (a node case
  checks the bodies).
- **Debug words** (debug.js): `<world>:<surface>` forces that surface (`tunnel:carved`), the spec's `scheduleWord`, where
  it has one, runs the schedule instead, `piece:<name>` places that kind alone (at least density 0.7), an unknown name
  forces nothing and is listed as unknown, `fill:off` builds no fill (the proof the kit is neutral).

Every instanced mesh under the fill's root has `frustumCulled = false` (a kind's mesh, a late extras mesh, and a life's, which
the kit sets after the life's build): instances spread past the base geometry's bounds, and three culls by those. The root group
is not drawn and the pair's warm meshes live on a scratch scene, so nothing else can be culled.

Already met by the seam: `anchor: 'floor'` reads the world's `floorAt` (else the land's height), and a "pair compiled" signal is
not needed (a check calls `gpu.compile` itself).

## One short example

```js
// worlds/fill/grid.js
import { registerFill } from '../fill.js';
const hexes = (ctx, uvw) => ctx.S.mix(uvw.lamp, uvw.tint, ctx.S.step(0.5, ctx.S.fract(uvw.zc.div(8))));
const arch = {
  geometry: (T) => new T.TorusGeometry(1, 0.05, 6, 24, Math.PI),
  material: (ctx) => { const m = new ctx.T.MeshBasicNodeMaterial(); m.colorNode = ctx.u.colA; return m; },
  weight: 1, radius: 1.1, size: [6, 14], place: 'around', spin: false, anchor: 'floor',
};
export default registerFill('grid', { surfaces: { hexes }, pieces: { arch }, life: [] });
```

The grid module imports and exposes it (`fill`), wires its colour hook through `fillWire` as above when it has surfaces,
and its debug words `grid:hexes` and `piece:arch` work with no change to debug.js. The tunnel is the first world filled (its section in [web-voidgarden-fill-worlds.md](web-voidgarden-fill-worlds.md)).

## Checks

`scripts/web-checks/node/voidgarden-fill.mjs` (the schedule, the cuts in time, the placer and its options, the feed, the
debug words, the kit and the prepare cases against the real `worlds/index.js`) and
`scripts/web-checks/voidgarden_fill.py` (a style of today's with the kit equals the same with `fill:off`, the forced surface and
piece show, a scheduled run swaps its pair, a still is deterministic, the fill made ahead is adopted, and its first draw
against a cold one on fresh pages).

## The worlds' fills

Each world's section (its surfaces, pieces, life, words and checks) is in
[web-voidgarden-fill-worlds.md](web-voidgarden-fill-worlds.md): tunnel, underwater, grid, space, data, sky and mirror.

## Liquid blobs (`layers/liquid.js`, `layers/liquid-kinds.js`, `tsl/liquid.js`)

Blobs that rise out of the river, an ingredient of the ground and mirror worlds, not a world of their own. About 58 % of the
visits to a river carry them (a seeded pick); each visit picks its size, side, number of drops, first finish and first
arrangement, and each rising takes the next finish (chrome, oil film, glass) and arrangement (a turning shell, a tilted ring,
a climbing helix, twins), morphing to another halfway through. A rising lasts 16 s: the body climbs out of the water on a
neck that pinches off, lets whole drips fall, and returns. It drifts from 36 units ahead to 19
(or 27, 34, or from 48 to 42 under a camera 8 units up or more). Its place is picked on
screen: clear of the centre piece and inside the frame at six ages of the rising, each through the camera as the flight line
will have turned it by then (a still: at its own moment), in the mirror world on the side of the fold that is shown as drawn
(lower if need be, never under a kaleidoscope; read from the mirror's own uniforms, `ctx.world.folds`, since an atmosphere
wraps the post hook). A centre piece that is still growing in (a visit's first 3 s) is given the room of its full size. The
foot is over the river's water along the whole path and no bank stands round it up to the body's underside; a narrow river
takes a cluster of 0.8 or 0.65 the size. A rising with no such place tries again on every bar. None begins while a shot looks
more than 0.8 rad away from the flight line, or in a scene with less than 8 s left before it may change: what rises is seen.

In a fast flight (faster than 24 units a second) a rising lives faster and its place is looser, so that more of them
find one: it drifts from 26 ahead to 17 (or 36 to 19, 36 to 27, 20 to 14), is looked at on screen at the first four ages
only, keeps less room over the centre piece and has its water read for the first seven of nine moments of the path.

While it is up, a drop that would run into a bank or come to the centre piece's body on screen is drawn in towards the core,
and a cluster that the turning flight takes to the picture's side, or whose body comes to the centre piece's, goes under. `node/voidgarden-liquid-place.mjs` flies
70 visits over the real land, and 40 river visits through a drop, and holds how rarely a cluster touches a bank or the
centre piece, that few risings end within 5 s and that most river visits of a drop have one.

In a visit with a city a rising also needs a path 2.4 of its sizes clear of every tower; where a tower comes near, the drops are
drawn in so that none reaches it, and a cluster that a faster flight brings to within 1.5 sizes of one goes under before it. Nothing
rises while the ground melts or a melt waits for its bar line, and a cluster that is up then goes under first
([web-voidgarden-melt.md](web-voidgarden-melt.md)). `node/voidgarden-shared-visits.mjs` proves both.
No scene is left through ink ([web-voidgarden-ink.md](web-voidgarden-ink.md)) while one of them runs.

The cluster is a smooth union of at most 13 spheres, raymarched on the back of its own box into a half-size (WebGPU: 0.6)
target with its own depth and coverage, then laid over the scene by the same box with that depth, so the hills hide it and
the air's haze takes it, more with distance. A ray that misses by less than a target pixel covers part of it, so the outline
is soft; a ball takes part with no more smoothing than its size carries, so a drop that shrinks away leaves no step. The march costs only the box's place on screen. It reflects the scene's own sky and palette (glass
bends the sky through itself and lets the scene show through its middle; it does not bend the land behind it). A flat sheet on
the water carries the rings where it left and returns and where the drips land, a dim patch and a little light where the body
stands over it, and the body mirrored from the march picture.

A highlight is held at 8 a channel (one software GL ran a few red pixels to the half float's end, which the post chain
streaked across the picture). The march costs by the box's place on screen, so the drops are drawn in towards the core as
far as it takes to keep that rectangle under half of the picture.

The pass exists only while a visit shows it, compiled ahead out of the scene (for the visit made ahead, else after the first
40 live frames or 2 s) and is let go, after any compile still in the line, when the next visit has none. When the budget gives
up the worlds' effects (`wfx`, read every frame) a cluster that is up sinks within a second and stays off for the rest of the
visit. A rising begins only on a beat that opens a phrase (every 16th), or on a later bar when that one found no place; bass pulls the drops together, a snare splits them, a
kick swells them (each hit pushes a spring from where it is, more weakly the further it is out, so a roll spreads the drops
to about twice their reach at rest at most), a drop of the music throws them up. Still, pause and mute
hold it. A still draws one moment picked by its time.
`?vg-debug=blobs:on|off|near|chrome|oil|glass` forces it (the first forced rising takes any beat; `near` holds one risen near
the camera, the cost's worst case).
