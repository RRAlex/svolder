<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the text and look lenses, the mosaic, the panes, and the next lens

The two text styles, the four look styles (colour split, datamosh, VHS, prism), the mosaic's tiles, the voronoi's panes and how the next lens's composite is made
before it is drawn. The lenses' outlines are in [web-voidgarden-lens-forms.md](web-voidgarden-lens-forms.md), their
cadence with the other effects' in [web-voidgarden-effects.md](web-voidgarden-effects.md), the theme's page is
[web-voidgarden.md](web-voidgarden.md).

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
lens can be drawn (not at a phone's grit step, not with the lens off) and only until the plan is compiled; the cache keeps the entry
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
so it grew by the four looks' branches (about 14 more `tcb` sites and three more reads of the previous picture). Every such read is the
call of one function, `shownAt` for the picture now and `keptAt` for the one before (`readsOf` in `tsl/post.js`: the scene in its air, the bloom,
the tone, the encoding), so a read more is a line more. The pixel sort looks for its brightest point without the air (`bareAt`). They are made anew for each program: the renderer keeps the text of a named
function, and a uniform's place differs between two programs. The four looks' own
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
  datamosh reads it (three taps of the half-size copy, one of the scene, one of its bloom and, in haze, two of the depth); without it (a bisect, or
  a phone's grit step, which draws no lens anyway) it draws one tap of the current frame, displaced, or the block's centre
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

## The mosaic: tiles the music plays (`layers/lens-mosaic.js`, `tsl/lens-mosaic.js`)

The picture laid in small square tiles that stand still on the screen, each one colour of it, with a thin joint in that colour a little darker (less
so between fine tiles: all the joints together take a twelfth of the light at most). At rest it is flat; only what moves has an edge, a lit side and a rim.

- **The size is how dense the music is** (`densityOf` of vj/surprise.js, over about a bar): large tiles (24 px of an 800 px high picture), then
  quarters of them (12 px), then quarters of those (6 px, and never under 6 real pixels). It is judged on a bar's start and held to the next, and holds a
  little past its edge (`TILES.hold`). A change runs outward from one point: the cuts open in a tile, then its four parts turn over one by one and come
  up with their own piece of the picture; four that join do the same backwards. A new use begins at the size of the moment.
- **The size follows the shape too.** `fitShape` (layers/lens.js) says how wide a shape's narrowest usual part is (a band, a strip, a spiral's arm), and
  at the least about ten tiles lie across it, twenty of the large ones (`TILES.across`). So only the biggest shapes have all three sizes in a calm part,
  most have two, and a narrow one has the finest alone.
- **The snare sends a wave** from a point of its own each time, along a bar or a strip: tile after tile turns over once, showing its edge, then its lit
  back, then the picture. A wave runs from one of the scene's colours into another round its ring, and is timed to reach the shape's end.
- **The kick lifts single tiles**, one in ten and others each time: they come forward over their joint, lit in one of the scene's colours, with a bright rim.
- **One thing at a time on a tile.** What begins while another runs starts from the same point and runs as fast, so it follows behind; a change
  that would come sooner than a tile takes to turn waits (under a beat), a snare that would is left out. So nothing jumps.
- **It hears the song's own kick and snare** also while the lens hangs on a cable (`hits` of the director's input); the cable's
  strength then lights the rims of what moves (`pulse`).
- **The motion level.** At Calm no lens is drawn, so no mosaic either (at a level of a half the tiles that turn would be half as many and the lift half as
  high); at **Still** nothing begins. A still, with no beat events, is the live picture at rest.

A tile's side and the joint's width are whole pixels and the grid is laid from the picture's middle, so nothing shimmers. A tile reads the picture
and the bloom once each, and in haze the depth.

What it costs: all that is one number for the whole lens is worked out once a frame (`writeMosaic`), as plain vec4 uniforms, eight a slot and four for
all: they share the one buffer of all plain uniforms, as the forms' do, so no buffer and no texture is added. A kick, a wave and a change have a branch of
their own that no pixel enters while there is none. And where the mosaic lies over the whole picture the lens composite does not work out the picture
under it (`hides` in tsl/lens.js, `painted` in tsl/post.js), which is more than the tiles take. The full composite has no such way round.

Checks: `node/voidgarden-lens-mosaic.mjs` works the shader's own text out on numbers, with the real director's: nothing without a beat, the
kick, the wave, the sizes and their changes, flat at rest, ten tiles across every shape, whole pixels at five picture sizes, the slots apart, Calm and Still, a still against the live picture,
one read of the picture, one whole piece of it a tile under the cover's glass. `voidgarden_cover_lens.py` looks for the tiles where they lay under that
glass. `voidgarden_lens.py` draws the mosaic in a circle and over the whole picture with the lens composite and with the full one, pixel against pixel: the
second holds that what is left out was hidden.

## The panes: a stained-glass window the music plays (`voronoi`; `layers/lens-panes.js`, `tsl/lens-panes.js`)

The picture behind a window of irregular coloured panes in thin dark lead. A pane is all that lies nearest to its middle, less a weight of its own, so its
sides are straight and small panes stand beside large ones. The middles are those of a square lattice and of its squares' centres, each going round a
place of its own. Each pane shows the picture a little larger (`PANE.shows`) and from a place of its own, so what moves behind the window breaks along the
lead. Its glass has one of the scene's three colours, from nearly clear to deep. No bevel, no gloss from a side, no black ground: the lead is a dark
piece of the picture, with a fine light along it.

- **Never still.** The panes go round their places and the window sways and turns a little, faster with the music's energy. A bar's start swings them all on
  towards another arrangement: two springs, the quickest pane's and the slowest's, so they answer one after another, pass their place a little and
  settle, and stand beside other panes than before.
- **How dense the music is** (as the mosaic's) says how many there are: about 0.030 of the picture's height wide in a calm part (29 pixels of 970), 0.018 in a
  dense one. The centres of the squares weigh so little in a calm part that they have no room; as they grow heavier they open one after another between
  the others (`open`, `PANES.openS` seconds). A bar's start judges it, half way or not at all: at rest they are all open or all shut.
- **In a narrow shape they are smaller**: at least eight across its narrow side (`fitShape`, as the mosaic's; a strip's own width goes by its seed),
  but never under eight pixels (about twelve in a calm part), so the thinnest bars and most spiral arms have three to seven.
- **The kick lights single panes from behind**, others each time, each in its own colour.
- **The snare sends a front of light** from where it lands: pane after pane lights up whole, and the lead stays dark between them. In the side strips it starts at
  their end and runs along. A snare that comes before the last front is through (`PANES.nextS`) is left out.
- **The motion level.** Half of everything at a level of a half, at **Still** the window stands. A still is the window's first moment.

What it costs: about what the flat cells did. A pixel weighs four middles, and five while panes open, where the flat cells weighed nine: its square's four
corners while the centres are shut, the ends of the nearest side and the two centres on both sides of it while they are open. At rest fewer than three
pixels in a thousand find another pane than they would among all eighteen (two in a hundred at most while panes open). The sway and the turn are worked out once a frame. The numbers lie in the mosaic's
uniforms (a slot wears one style at a time), so nothing is added there. In the loop over the slots they are copied into one variable each: a `select` in the
shader language makes a variable of every step, and the full composite has 8 KB for all of them.

Checks: `node/voidgarden-lens-panes.mjs` works the shader's own text out on numbers, as the mosaic's does (`fixtures/lens-numbers.mjs` holds what both share).
`voidgarden_cover_lens.py` looks for the lead where it lay under the cover's glass, `voidgarden_lens.py` draws the lens with both composites.
