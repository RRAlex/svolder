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
  the lens's copy of `toned` inside the shape), so thermal stays thermal, folded, and a style that reads off its own pixel moves with it (mosaic and voronoi take the shift at their cell's centre, so a cell stays flat); a style 4
  lens keeps its own fold, unchanged, with the glass pieces lying over it. `k` follows the cover's strength in and out and goes down to 0 and up again across a change of
  count, so nothing snaps. With no kaleido `w` is 0 and the lens's pixels are as they were. No uniform buffer or texture is added to
  the post composite: the carrier is a component of a uniform that already existed.
- **Reflection.** See below.

Still, reduced motion, Calm, silence, pause and mute give none (the director's `allowed`; the effect ends at once).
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
texture slot: the land tube's material is already at WebGPU's 16 sampled textures). The layer fills it from the cover's canvas
once per cover (`imageOfCover`, a box filter by halves).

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
