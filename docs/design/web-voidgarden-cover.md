# Void Garden: the album cover's effects

The track's cover, shown for a few bars now and then. It is the live VJ's alone: the conductor offers it as a
`vj-cover-lens { effect, bars }` event ([web-voidgarden-content.md](web-voidgarden-content.md) has the cover's decode, the
offer's guard and the pass); `frame(seed, t)` and the stills never show it. This page is the six effects, the lens outlines
the cover sits in and the reflection.

## The six effects

`COVER_EFFECTS` (layers/cover-effects.js), in the order of the shader's numbers:

| effect | where | held | what it draws |
|---|---|---|---|
| `duotone` | slot 1's lens | 2 to 4 bars | the cover's light mapped onto the palette's pair |
| `halftone` | slot 1's lens | 2 to 4 | a turned grid of dots in the cover's colours, sized by its light |
| `tiles` | slot 1's lens | 2 to 4 | the cover cut in 5x5 squares that trade places on every beat |
| `tint` | the whole frame | 4 to 8 | the picture blended toward the cover read as a slow colour field on `colA`, `colB` and `colAccent` |
| `kaleido` | slot 1's lens | 2 to 4 | the cover folded into 3 to 8 mirrored wedges that turn with the music, drawn as glass over the lens's own picture folded into the same wedges |
| `reflect` | the ground and the tube walls | 4 to 8 | a mirror image of the cover in the surface's colour, strongest at grazing angles |

One offer gap serves all six (`COVER_GAP_S`, 120 s); the effect is the freshest through the VJ's memory. The offer carries
2 to 4 bars; `barsFor` doubles them for `tint` and `reflect`, the slow ones that are the scene. `needsLens(effect)` is false
for those two: they start on the offer (the other four wait up to 8 bars for a lens, and end with it).

Every appearance draws its own numbers from its count and the beat it began on (`start` in layers/cover-lens.js): the
kaleidoscope's first wedge count, turn and direction, the tint's drift and which end of the palette's ramp the dark parts
take, the reflection's roughness and its sideways shift. They animate while shown: the turn follows the mids, the tint's mix
the mids and highs, the reflection's roughness breathes and its picture drifts.

- **Tint.** The tint's own material (a quad that multiplies the picture, no shape): `out = picture * mix(1, gain, k)` with
  `k = amt * tint`, the mix (`TINT_MIX`): 0.12 at the floor, 0.35 at a loud peak (mids and highs together, smoothed). Blacks
  stay black and the picture's light stays; only its colour leans to the field's. The field is five taps of the cover image
  (below) round a drifting, warped point, mapped onto `colA`, `colB` and then `colAccent` in the lights; `gain` is that colour
  over its own light, held between 0.5 and 2.
- **Kaleidoscope.** `3..8` wedges (`WEDGES`). The count changes only on a `section` event and, at a seeded chance, on a bar's
  first beat; the old and the new count cross-fade over 0.6 s (`wedgesPrev`, `wmix`), and no new change starts until it is done. The wedges turn by `turn`, which
  grows with the mids; the picture breathes a little with the turn.
  The wedges are glass: their alpha is `amt * glass` (`GLASS` 0.4, held in `state.glass`), the
  other effects stay opaque. Under them slot 1's lens folds its own picture, any style but the kaleidoscope (4), into the same wedges about its
  centre (mirrored the way the cover is, the seams at `turn`): `glassOf` gives the count, the share `k` and the turn; the layer
  puts them on `ctx.lensState.glass`, and `writeForms` (tsl/lens-forms.js) carries them in slot 1's mix vec4, whose `axes` and
  `fold` are then the count and `k` and whose free `w` is `GLASS_ON` (10) plus the turn. In tsl/lens.js the pixel is folded once about the lens's centre by `k` (a shift added to every read of the picture, `tcb`, and
  the lens's copy of `toned` inside the shape), so thermal stays thermal, folded, and a style that reads off its own pixel moves with it (mosaic and voronoi take the shift at the middle of a tile or a pane, so each stays one whole piece); a style 4
  lens keeps its own fold, unchanged, with the glass pieces lying over it. `k` follows the cover's strength in and out and goes down to 0 and up again across a change of
  count, so nothing snaps. With no kaleido `w` is 0 and the lens's pixels are as they were. No uniform buffer or texture is added to
  the post composite: the carrier is a component of a uniform that already existed.
- **Reflection.** See below.

Still, Calm, silence, pause and mute give none (the director's `allowed`; the effect ends at once).
`tint` and `kaleido` run on every tier; `reflect` is off on a phone (`(pointer: coarse)`, read once) and when the budget stands
at its last step (`reflectAllowed`: the frame's `budget.step` is `budget.steps`); there the conductor's offer of it becomes the tint (no slot goes empty), and a running one
ends. A forced word shows it whatever the ladder has shed.

An effect that has a pass starts only when the pass has drawn once, unseen (`ready`), so no pipeline is built on a shown frame;
the reflection has no pass and starts at once. The tint and the shapes are two materials (the tint's blends by multiplication).

## The cover in a form lens

The pass draws the lens's own outline for the seven forms (star, blob, ink, leaf, shards, smoke, arms): the plain vec4
uniforms of tsl/lens-forms.js (`createFormUniforms(T, S, 1)`, filled by `writeForms` from `ctx.lensState` at each draw)
and `outlineNode` for both ends of the morph (`coverOutline` in tsl/cover-lens.js), so the cover's edge follows the
morph, the axes and the fold of the lens it sits in. Spiral, diagonal and concentric lenses keep the circle. A form lens
is held like any other (`lensHeld`); only `full`, `strips` and `letterbox` give the cover no place.

## The reflection

tsl/cover-blend.js, `reflectRgb(ctx, rgb, p, n, rd)`: a wrapper round the land's colour (layers/land.js, after the world's
`hooks.colour`, with the normal from the fragment's derivatives and the direction from the camera) and the sponge's wall
colour before the mist (tsl/sponge.js). `reflectOf(ctx)` holds its uniforms on the context: `amt` (0 when not shown, the branch
is skipped; `hide()` zeroes it), `rough`, `ph` (the noise's clock), `off` (the picture's sideways drift) and `img`, the cover as
32 x 16 colours in linear light: one `uniformArray` of vec4 (one uniform buffer of 8 KB in each material that reads it, no
texture slot: every material of the land wears the reflection, and a stage is sure of 16 textures only). The land reads three
of them, its cache's ([web-voidgarden.md](web-voidgarden.md)), and a tunnel wall up to three more where two surfaces meet: the
relief, the letters and, on WebGL2, the spectrum. The layer fills the array from the cover's canvas once per cover
(`imageOfCover`, a box filter by halves).

The reflected ray is roughened (a slow wave and a fine ripple of the position and `ph`), mirrored at the horizon (a ray that
goes down reads the picture as one that goes up), and mapped so the picture fills the band the fresnel shows: elevation 0 to
0.4 rad is the picture's full height (the horizon at its foot), 1.2 rad of azimuth its full width, mirrored past its edge. It is
read with two taps across and three rows down (a short smear toward the horizon, the wet ground's streak). The mix is
`amt * 0.5 * (1 - |n.v|)^3`: at most 0.5 of the surface's colour at grazing angles, none looking straight down. No pass
exists for it; the layer only writes the uniforms.

## Words and checks

`?vg-debug=cover-lens:<duotone|halftone|tiles|tint|kaleido|reflect>` keeps one on (a circle of its own when slot 1 has no
lens, the whole frame for `tint`, the ground for `reflect`), on live frames only.

`?vg-debug=cover-card:<effect>` is the review cards' word: the same effect, drawn on a still over a picture drawn by code
(`coverFixture`: a sky, a sun, hills, a lake, a few shapes; never the live cover), the director's `at(t, lens)` showing it fully, the
turn, drift and clock from the still's time alone, so a clip of stills moves. No default path reads it: the live app and
`frame(seed, t)` never show the cover, and a still without the word shows none.

`node/voidgarden-cover-lens.mjs`: the six names, the hold of each, the lens needs, the wedge count's seeding and its changes,
the tint's mix between 0.12 and 0.35, the form lenses held, and the pass's form uniforms and radius against the lens's own
outline, and the lens fold (`glassOf`: the count, the share through 0 at a change of count, none for the other effects; `writeForms`:
slot 1's `w` only while it is asked). `voidgarden_cover_lens.py`: each effect draws, the glass kaleidoscope shows the scene and mirror-folds a
thermal lens, the cover's edge lies on each of the seven outlines within 2 px,
and the reflection differs from none in the ground, `tube:land` and `tube:sponge`.

## The lights become the cover (`layers/cover-lights*.js`, `layers/cover-glass-plan.js`, `tsl/cover-{lights,glass,glow}.js`)

The city's windows and points of the sky lift off, climb their towers, run into six arms that wind the same way round one
middle, and settle there from the middle outward as the track's cover, in a ring of sparks, while the scene's light goes
down. On the drop the picture breaks along its own shapes into slabs of glass, about a third of which pass beside the
camera; each lets its lights go, which rise into a veil over the skyline, left to right as they lay in the picture, and
fall as rain from one side to the other. Each drop lights a window ahead, on the facade's own grid; a tower takes no more
than it has room for, and what finds none falls on the ground or the water and runs out in a ring. A few stay as stars.

- **Glass.** The shapes are clusters of place and colour; their borders are smoothed once and shared, so the panes tile the
  picture (small shapes join a neighbour, a busy cover ends at 52 at most). A pane is a mesh with walls, round bevels and,
  where its outline is seen, a rim about a pixel wide that fades to nothing: that is its anti-aliasing. Hanging, the panes
  are one bent sheet lit by its own relief; the cuts open and glow as the drop nears. No depth is written: a fixed order,
  the slowest toward the camera first, is right at every moment. The glass leaves the scene's alpha at what still shows
  past it.
- **Light on the world.** The picture is reduced to 12 lamps (8 on a phone), which go where their lights go. One pass at
  half the canvas reads the scene's depth and colour and adds their light to ground, walls and water, where the hanging
  cover is mirrored. Close to the eye all takes one even light, as its pixels would show as steps round a plant. It draws
  into the air's shafts target (`ctx.air.light`, after the shafts), so the composite and the world's materials are as
  they were. It is left out when the budget drops the worlds' effects.
- **When.** One visit in eight of the ground, mirror and cloud worlds, with a city or a starry mood, once, starting on a
  build or the director's warning of a drop; no drop within seven seconds of hanging and it goes on the next bar line.
  Where a song only goes on it starts on a phrase line (`LIGHTS.settles` bars into the visit or later, with `LIGHTS.whole`
  bars of the scene left) and bursts half a phrase later; a drop that is coming by then has it instead.
  Never with no cover, silent, paused, muted, at Still, a transition, a heavy moment, blobs up or the
  ground molten; the liquid and the melt wait while it is up, and the lenses fade out for it as for any main moment
  (`main` in the lens director's input). It counts as a heavy moment for the budget's VJ rung.
- **Calm** drifts apart instead of flying past. A phone (coarse pointer) draws 76 lights a side in place of 112.
- **The cover.** Any cover, grey ones too (`ctx.coverArt`). A dark one is raised (up to five times), a white one held
  under white, so the picture keeps its shapes. A portrait keeps its shape.
- **Cost.** Three draws: 14144 quads (6476 on a phone) and 220 ribbons (80) from tables of 32 floats a light, and the glass
  (about 10000 vertices, room for 30000; two textures: the cover, its relief); and the half-size pass (three textures).
  Tables are written when it begins, the lights' again at the burst. Made beside the frame, in a chosen visit only, before
  the pictures exist: each picture's place is held by a small texture of its own, as two that share one become one slot.
- **Words.** `?vg-debug=coverlights:on` repeats it, `coverlights:off` keeps it away, `coverlights:<seconds>` holds that
  moment (the drop is at 6).

`node/voidgarden-cover-lights.mjs` covers the share, the covers, the shapes, the panes and their store, the table, the
lamps, the windows, the clock and the layer in the real list; `voidgarden_cover_lights.py` the look on both renderers.

## The cover as a landscape

`layers/cover-land.js` runs it, `layers/cover-land-plan.js` is its field, clock and heights, `layers/cover-land-flight.js` its
camera, `tsl/cover-land.js` the glass and `tsl/cover-land-life.js` what lives in it. The track's cover comes up out of the
valley as a field of worn glass columns in its colours, seen whole from the air; it plays with the music and grows with the
tension; in a hush it lies down flat, a mosaic; on the drop it shoots up and the camera flies low through it for four bars;
then it goes under and the land comes back.

- **When.** A visit to the ground, from the track's second scene on, with a cover in hand, and with no city, no blobs, no
  land as bars, no lights that become the cover and no drawn land, when it is its turn
  ([web-voidgarden-turns.md](web-voidgarden-turns.md)); the ground does not melt in it. It is decided at the visit's first update, by the seed (`COVER_LAND.share`),
  and the pick of the next scene looks for one (`PICK.carries`): about one visit in sixty with the drawn places in the set, one in
  sixteen without.
  With no cover it is never picked, so a screen that has none sees the visit's other things. The budget's `wfx` rung sheds it.
- **The clock** (`createStage`): `off`, `rise`, `stand`, `run`, `leave`, `off`. It rises on a bar line: in a build, when a
  section heard before is back (vj/song.js), or on a phrase line once the visit has shown its land for eight bars. The drop is
  taken where it is heard: the loudness coming back after a hush, or the beat after the director's warning; the director's own
  event is late. With no drop a phrase line takes its place, a little less. A hidden page, a gap or Still cuts it: the land is
  back in the next picture.
- **The VJ** sees `input.staged` while it is up: no world change, no crazy moment and no cover lens starts, and the scene clock
  begins again as it rises. The lenses give way to it (`ctx.coverLand.room`). The flight waits at the field's far end (`rig.carry`), the hero with it.
- **The field** (`fieldOf`, `dressCover`): 96 columns along the picture's long side, 150 units, the picture's own shape. The
  cover is read once, at the field's size. Its height is its light, between its own darkest and brightest; a picture of one tone
  stands as hills. A bright cover is dyed deeper and a dark one lifted, and what is grey takes the scene's pair at its own light
  (the darker the more), so white is clear glass and black is a dark mirror. The outlines (`createOutlines`) are the cells of a
  jittered grid, eight corners each, cut once a page in slices.
- **The heights** (`createHeights`) are springs on the CPU, one a column, written to a float table each frame: patches of the
  picture share a band of the sound, kicks run out as rings, and after the drop a lane is carved for the flight.
- **The glass.** Three instanced forms by distance, 145, 49 and 17 corners a column, near ones first, only what the view holds.
  Near: the glass is an uneven prism, so the bent ray leaves by one of five back walls, and where two of them meet their edge is
  seen. A wall met too flat mirrors the inside. The dye drinks more the longer the way, of its own colour too, so that thick glass
  is dark even in one bright hue. Thin sheets lie across it, a crack flashes in the sun, the polish shows the column across the
  lane, dark glass is a black mirror, and the top has a skin, or a column reads as an empty cup. The middle form has no cracks and
  turns into the far form's face before it hands over. Only front sides are drawn: neighbours share a wall.
- **The size** is told by small pines on the columns beside the lane, lanterns that light the glass round them, and a flock that
  circles the picture and then flies ahead.
- **The land** wears variants of its materials that go under (`ctx.land.warmMelt`, as the liquid ground's), the flora rides, and
  `ctx.melt.lift` answers for what is placed on the CPU. Everything is made and compiled beside the frame once a visit is
  picked, and let go when it is over.
- **Words**: `?vg-debug=coverland:on` (every ground visit it can be in, a made-up cover for want of one), `coverland:off`,
  `coverland:demo` (over and over to a made-up track), `coverland:<seconds>` (held at that second of it).
- **Proofs**: `node/voidgarden-cover-land.mjs`, `voidgarden_cover_land.py` (`WEB_CHECK_SHOTS=<directory>` keeps its stills).

Every number is a proposal. The times come from calculation, the looks from the live page on both renderers:

| Number | Value | Reason |
| --- | --- | --- |
| Share of the ground visits that are free for it | 0.8 | the pick decides how often there is one to be free (`PICK.carries`) |
| Earliest | the track's second scene | the first scene shows the place itself |
| Columns along the long side | 96, or 60 on a light budget | a face or a word on the cover can still be read from the air |
| Long side | 150 units | the flight crosses it in one four-bar phrase without racing |
| Start of the field | 62 units ahead | the whole picture fits the view as it rises |
| Land goes under by | 14 units | the highest hill beside the river is below the field's foot |
| Rise | 1.15 s from middle to edge, 1.3 s before a drop counts | a wave, not a switch, and never cut off by an early drop |
| Full height before the drop | 5 to 11 units, by the tension | leaves room to grow |
| Lying down | 0.25 units | a mosaic that still catches the light |
| Full height after the drop | 17 units | well above the camera's low flight |
| Hush | under 0.45 of the mean loudness for 0.1 s, back over 0.72 | one quiet beat counts, the gap between two kicks does not |
| Stands | 4 to 16 bars | one phrase at least, two long ones at most |
| Waits with no build | 8 bars | the visit's own land is seen first |
| Flight | 16 beats, held between 6.4 and 9.6 s | four bars, at a speed that suits slow and fast tracks |
| Goes under from | 0.82 of the flight, over 2.6 s | the land is back as the camera comes out |
| Kick rings | 4 at once, 62 columns a second | a ring is out of the field before the fifth kick |
| Lane | free within 2.6 units, full walls from 10 | the camera touches no glass, and the walls stay near |
| Near and middle forms reach | 26 and 74 units; with `wfx` shed none and 40 | cracks and sheets are smaller than a pixel beyond |
| Haze on the picture | 0.42 of the land's | from the air the cover is read through 60 to 200 units of it |
| Shade from column to column | 0.58 to 1.13 near, 0.74 to 0.98 far | no two alike beside the lane, and a pale cover's drawing not lost from the air |
| Pines, lanterns, birds | 64, 44, 26 | enough for one in every view of the lane, one draw each |
