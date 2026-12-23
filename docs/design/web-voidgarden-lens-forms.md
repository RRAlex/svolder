# Void Garden: the lens forms and the kaleidoscope's axes

The soft shapes of the lenses are all one outline, and the kaleidoscope folds a different number of axes in each section.
The pure half is `layers/lens-forms.js`, the shader's twin `tsl/lens-forms.js`; the director that runs them is
`layers/lens.js` ([web-voidgarden-effects.md](web-voidgarden-effects.md) has the lenses' cadence).

## One outline

A form is a polar radius of the angle `a`, in the shape's size, from 20 numbers (`FORM_FLOATS`, five groups of four):

    R(a) = base + a1 * |cos(n1 a / 2 + ph1)|^pw + a2 * cos(n2 a + ph2)
         + an * (0.5 sin(3a + nph) + 0.3 sin(5a + 1.7 nph) + 0.2 sin(8a + 2.9 nph)) + af * (tri(fn a / 2pi) - 0.5)
         + cn * max(1 - |a| / cw, 0)^2 + hd * (H(a) - 0.33)

`tri` is a triangle wave from 0 to 1, `a` is `|a|` for a form that is mirrored (`sym`), and the radius is held over 0.12. The cone
term is a point on the axis (a corner with a smooth foot). `H` is the hashed teeth: the circle is cut into `fn` teeth,
each draws a radius `h^2` from a sine-free hash of its number and the seed `hs`, and `H` mixes a tooth's radius into the next (eased where
`hk` is 1: round lumps, the ink and the smoke). Where `hp` is 1 the teeth's points are joined by straight lines instead (the shards).
`outlineR` (JS) and `outlineNode` (TSL) write the same sum; `voidgarden-lens.mjs` evaluates the shader's on numbers and
compares. The lens shape is `length(q) - r * R(a)`, with an edge `soft` wide (heights) for the smoke and the ink.

## The forms

`SHAPES` ends with `ink`, `leaf`, `shards`, `smoke`, `arms`; the `blob` and the `star` (the flower) moved onto the outline.
The `circle`, `triangle`, `hexagon`, `spiral` and the edge and sphere shapes keep their own code.

| Form | The point in the outline | What moves it |
|---|---|---|
| `star` (flower) | 3 to 12 lobes, an inner curve `pw` 0.55 to 1.9, both drawn from the use's seed | depth breathes with the phase, the mids and the kick |
| `blob` | one slow cosine, a little noise, turning on the lens phase | the phase, the mids (the waves' depth) |
| `ink` | mirrored, 12 to 16 eased lumps (a few big, many small) and noise, a soft edge | each `kick` event grows it (size, lumps, ragged edge: `INK_KICK`, `INK_DECAY`) |
| `leaf` | two pointed tips on one axis, mirrored about both axes: a negative lobe term (`abs(sin a)`) off a cosine of two folds | the bass sets the depth and speed of the wobble of its width |
| `shards` | 5 to 8 points at drawn radii joined by straight facets | the kick and the mids flex the radii |
| `smoke` | eased lumps and noise, an edge 0.05 heights soft and no rim | its phase drifts with the energy and the mids |
| `arms` | an N-armed star, N 3 to 9 | the kick and the mids lengthen the arms |

## Morph

A slot's form record (`createForm`) holds the outline of the form it shows (`a`) and of the one it heads to (`b`); the shader mixes
the two radii by `m`. A beat event counts toward the first morph (8 to 24 beats, `startForm`; later ones 12 to 32); a morph then runs
4 to 8 beats (`MORPH_BEATS`: one bar to two), `m` easing toward `mBeats / total`. With no beat event the goal stays where it is: nothing
starts and nothing advances. Motion Still and a muted or paused lens hold the drivers and ignore the beats. A slot that is not drawn
(no lens on, none fading) keeps its record still and counts as showing nothing.
A pick keeps every shape's weight: only when the draw lands on a barred shape (`drawShape`: the form its slot drew last, and the forms the
other slots draw now) does it take the next shape of an order the pick's own draw seeds, among the shapes with a weight. A morph's draw
skips the same forms. So no form comes twice in a row on a slot, and no two slots draw one form.
The word `formmorph:1` (with `lens:` and `shape:`; `morph:1` stays the land's) puts the forms on the frame's time alone (`holdForm`): a form for 12 seconds with a
morph to the next in the middle of them, a pure function of `t`, for a still or a clip, which have no beat events.

## Kaleidoscope and mirror

The kaleidoscope folds `axes` mirror axes (1 to 6, `state.axes`, the shader's `axes`): the director draws them at a section's entry (the
extra slots take other axes of the six). A pick takes the entry's axes at its start; a lens that is on when the entry comes eases to
them over a beat: `state.fold` goes to 0 (the shader mixes the folded angle toward the plain one), the axes change there, the fold comes
back. `axesGoal` is where they are heading. The two styles share `KALEIDO_WEIGHT`, scaled by how
detailed the scene is: `detailOf(kind)` is 1 for every world with terrain or a complex background (ground, underwater, tunnel, grid,
data, mirror: the land drawn twice) and 0 for the flat colour blends `FLAT_WORLDS` (sky, space); a flat backdrop keeps `FLAT_KALEIDO` (0.12) of the weight.
`layers/post.js` hands the director `detail` (from `ctx.world.kind`), `bass` and `mid`. About one detailed 32-bar scene in three shows one
(measured 0.38), about one in eighteen of the flat ones (0.05).
