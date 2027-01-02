<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the song's own loop

For 16 to 32 bars at a time everything in the picture plays one short loop of the song: the bar or two bars its drums repeat, exact on the beat.
What is lit is the rhythm, and a strike goes on in clean steps, so the eye follows a figure and not a flash. The drums are
heard and the loop is kept by `vj/pattern.js`; when it has the picture is `vj/pattern-when.js`; how a thing plays it is `tsl/pattern.js`, and `tsl/pattern-things.js` for what only one world has.

## When it runs

The song decides (`WHEN`), on the bar lines of its score (`proto/score.js`):

- **It begins** on a phrase line (eight bars, counted from the last drop) in a groove or a drop, when a loop has been known for 4 bars and is at least
  0.62 of what was heard in the last 4 (`fit`). A big show that is on (the folding ground, the lights that become the cover, the cover's
  landscape, the endless zoom) is not cut: the pattern waits for the next line.
- **It goes** on a phrase line: after 16 bars when a part of the song changes, when the scene's time is over (`vj/scenes.js`) or `fit` is under 0.68, after 24 under 0.78, after 32 always. When the drums stop it is gone
  at the next bar line, when they play something else for good at the next fourth bar.
- **The scene** changes as the pattern goes, not under it, and one that owes its change goes first: the pattern waits for the next line, one phrase at the most. Only the flight out of
  a passage begins under it, since it has one bar to begin on if it is to end on the scene's line; the pattern goes on in the world it leads to.
- **It rests** 8 bars when something new began in the song meanwhile, else 16, and never longer than it ran.
- **A song without a loop** (no drums, or drums that never repeat) never has it.

Over 18 steady songs it came four or five times and had a third of the bars, two runs of three 16 bars long; a scene lasts 24 bars beside it (20 without
it), 34 at the longest. A ballad, or a song with a drummer who varies every bar, has it once or not at all.

## What plays

The shaders are built once with the players in them. Each stands in a branch on `on`, 0 while the pattern does not run, so that nothing of it is
drawn or paid for then. It comes within a tenth of a second on its first strike and goes in about a second, without a new flash.

| Player | How it plays |
|---|---|
| `sky` | the kick's and the snare's rings behind the land, the sun a body that jumps on the one |
| `place` | light on the ground, the walls and the drawn lands: the kick's rings, the snare's sectors |
| `lights` | the light that stands in the place burns where the loop strikes |
| `centre` | the centre piece dances on its strikes |
| `space` | the gas is lit from within: the kick in shells round the way ahead, the snare in arms, with the gas's own edges; the stars flare in groups on the hats |
| `ground` | the river is full of light, a stretch further off with each strike of the bass; whole trees light up inside their crowns on the hats |
| `sea` | light inside the clouds: the kick in rings, the snare in whole banks; the puffs on the hats |
| `mirror` | the seam is lit in stretches out from its middle on the kick, the reflection's shades change colour in bands on the snare, the kaleidoscope turns one step a bar |
| `water` | rings on the water's underside a beat after the seabed's, the kelp in rows on the bass, the jellyfish on the snare, the flecks on the hats |
| `arches` | the fires at the feet of the arches: the one that is struck leaps up as a tall flame in the colour of the voice that struck it, lights its arch and the water in that colour and sinks back; the rest burn low |
| `rows` | what stands on a tunnel's wall, its panels, lamps, bodies and steam, is lit where the rings on the wall are and rests its own waves; the carved corridor's faces have the rings too |

It wears three colours of the scene, which go one place on every four bars. A thing that plays the hats or the bass plays the kick half a beat late
where the song has none of them.

## What makes way

No lens, accent, passage, new show or cue of the light begins while it runs and in the bar before. The kick's band on the ground, the
light's own round of 16 beats and the cables that would move the ground, the world, the sky or the centre piece rest, and are back by the
same number `on` goes by, so nothing jumps. The camera's cable goes on. The blacklight turns the picture into its inks by less than
half while the pattern runs, so that the loop's three colours are seen.

## The wheel of drops

Rings of glass and wax drops round the centre piece (`layers/drops-plan.js`, pure; `layers/drops.js` stands them in the scene and
`tsl/drops.js` draws them, one program, one draw). It is a player of the loop with a time of its own: `vj/ball-or-wheel.js` says when it is there,
before a drop and in the groove after it, and never together with the ball of mirrors. It plays the loop whether or not the pattern has the picture.

- **What it plays.** From the middle outwards the hats', the snare's, the bass's (wax) and the kick's ring, each place a step of the loop, and
  between them rings of small dots. A struck drop lights, leaps and throws a spray (nine for a kick, six for a snare), the bass sends a swell,
  and a struck step glows for two bars. The dots take their light from the steps of the ring next inside them. Each ring turns one place a
  beat, its neighbour the other way; six colours of the scene's set move one ring on every four bars.
- **A build and its drop.** One that comes in a build comes drawn in (at most `WHEEL.drawn` open) and draws in further, closes in the breath and
  bursts open on the drop's beat. One that the drop brings, on that beat, is there at once and bursts out of nothing. It stays wide through the drop.
  When it is called away it shrinks and goes in three beats.
- **Where it is.** Round the centre piece, its innermost ring at the piece and each one further out nearer to the eye, kept off ground and
  walls. A centre piece without a middle (the ground bars) has none: `ctx.wheelFits`. Its radii are shares of half the picture's height, or
  of half its width where that is narrower (`fitOf`), so on a phone held upright it fits.
- **What makes way.** While the pattern runs, the loop's other cells are turned down (`BACK` in `tsl/pattern.js`) and the place under them is
  darker; it touches nothing while the pattern does not run.
- **Calm** has no flash, leap, spray or burst: it keeps the steps. **Still** has none of it.
- **Light and cost.** It lights the place with four lamps of its own where what the song puts on top (`layers/arc.js`) leaves them free.

## Words

`?vg-debug=pattern:on` runs it whenever a loop is known, `pattern:sky+place` with these players alone, `pattern:off` builds none of it.

## Checked by

`node/voidgarden-pattern.mjs` (the loop), `node/voidgarden-pattern-when.mjs` (when it runs) and `node/voidgarden-pattern-live.mjs` (the switch, what makes
way, the branch in the shaders of both renderers) and `node/voidgarden-pattern-things.mjs` (which programs of each world play, on both renderers). The wheel: `node/voidgarden-wheel.mjs`.
