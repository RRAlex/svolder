<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the text and look lenses, and the next lens

The two text styles, the four look styles (colour split, datamosh, VHS, prism) and how the next lens's composite is made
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
lens can be drawn (not at the budget's grit step, not with the lens off) and only until the plan is compiled; the cache keeps the entry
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
so it grew by the four looks' branches (about 14 more `tcb` sites and three more reads of the previous picture). That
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
  datamosh reads it (three taps of the half-size copy, one of the scene and one of its bloom); without it (a bisect, or
  the grit step, which draws no lens anyway) it draws one tap of the current frame, displaced, or the block's centre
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
