<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the contrast

The last thing done to the picture before the grain: its lights hold and what lies below them sinks, so the scene stands out
against black. Only the light changes; every colour, shade and detail stays. In an intro and a break the picture goes darker still
and keeps one colour, and the drop brings the others back.

`tsl/contrast.js` measures and bends the picture, `vj/one-colour.js` says when one colour is kept (`V.one`), and `layers/post.js`
joins the two once a frame (`setContrast`).

## What happens to a picture

- **The veil comes off.** What lies over everything in a place, its darkest points too (haze, bloom, halation), is taken off as
  light. Black is black.
- **One smooth curve for the whole picture.** It is led by two of the picture's numbers, where its lights are and its middle: the
  lights hold, the middle is brought toward `AIM`. It is worked out at each point itself, so nothing gets a halo, and what was
  brighter stays brighter.
- **The quiet parts of the picture sink further.** The sky and the far distance, where little is drawn in them. Rings, towers and
  stars are drawn, so they keep their light. A large quiet bright area steps back a little.
- **Fine details of the dark** get back what the flat foot of the curve would take from them.
- **The colour goes with the light,** a little less far, and what the screen cannot show loses colour and not light.

With `one` above 0 the curve is steeper and the colours that are not the kept one fade out. The kept colour is the accent where at
least a twentieth of the picture wears it (`WORN`), else the one of the scene's other two colours the picture wears most: in the noir
atmosphere and in a sandstorm the accent is hardly there, and the picture would be grey. It is picked as a quiet part begins and
stays for all of it, unless it is nearly gone from the picture (`GONE`, 1.5 %): then it is picked again, and the hue turns within a
second.

## How it is built

The chain draws its composites, the transitions and the edge smoothing's source into `aaTarget`
([the edge smoothing](web-voidgarden-effects.md#the-film-finish-and-the-edge-smoothing-tslpostjs)). Once a frame, after the last of
them, `draw` measures that picture in small maps of a fixed size, so the cost does not grow with the screen:

| map | longer side | holds |
|---|---|---|
| `small` | 240 | a block's light, the darkest in it, how much is drawn in it, how much of it is far away |
| `near` | 120 | the same, softened over 3 % of the picture |
| `wide` | 30 | the same over 12 %, and the block's light to the eighth power |
| `key` | 1 point | where the lights are, the middle, the curve's exponent |
| `place` | 120 | what the last pass needs of them all |
| `pick`, `kept` | 1 point | the colour to keep, and the one that is kept now; drawn only while `one` is above 0 |

Both last passes (the edge pass and SMAA's output) call `finish` on the colour they are about to write, before the grain. What is
drawn over the finished picture (the whip blur, the cover lens, the atmosphere's screen pass, the flash, the veil) comes after it.

It is not on [the budget's ladder](web-voidgarden.md#the-frame-budget): a slow card gives up size, not this. It costs 0.3 ms of 25 ms
on an integrated Radeon at 1280 x 800, at most 0.6 with one colour.

**Hits.** A hit that gives the whole frame its colour (a white flash, a black frame, a strobe) is part of the picture the step reads,
and a white frame is one large bright area, which `place` would hold back. `finish` therefore gives the picture back as it came by the
strength of those hits (`full` of tsl/hits.js): a white flash is white to the corners.

**Pace.** `key` is blended into itself and follows the picture over about a second (`PACE.follow`), so a light on the beat does not
move the curve. In a new scene's first 2 seconds it follows faster, because the change itself may have hidden the picture. A picture that is
nearly black or nearly white tells nothing, and `key` stays as it was. A still and the very first picture take their own numbers at
once, so a still is the same each time.

## When one colour is kept

`V.one` goes from 0 to 1, stepped by the conductor beside `V.drain`:

| when | aim | speed |
|---|---|---|
| intro, break, for at most 16 bars | 1 | 0.7 a second |
| the same after its 16 bars | 0 | 0.7 a second |
| build | 1 if it is above a half, else 0 | 0.7 a second |
| a drop, from its hit (`V.room.on`, the song as the acts play it) | 0 | 9 a second; at Calm 3 |
| groove, a new track's first bars, silence | 0 | 0.7 a second |

The drop does not wait for the part to be named `drop`, which takes the director some seconds more. A part held by a debug word
counts instead of the hit. A build that begins within 0.7 s after the 16 bars are used still finds the value above a half, and
keeps one colour for all of it.

The bars are counted over quiet parts that follow each other with no more than a build between them; a groove, a drop or a new track
gives the next one its own 16. Without the limit, calm songs kept one colour almost throughout. Over 7.8 hours of real songs it is
on for 5 % of the time, nine times an hour, half of them under 22 s, the longest 54 s. Time away from the page uses up no bar. A still and
Motion Still know no song: every colour.

## The numbers it is held to

Against the picture without it, over 78 live pictures of 18 worlds and atmospheres (light as OKLab tells it, 0 to 1):

| | all colours | one colour |
|---|---|---|
| clear details still visible | 100 %, the worst picture 98 % | 98 %, the worst picture 89 % |
| pairs of colours still apart | 100 %, the worst picture 99 % | 98 %, the worst picture 94 % |
| the lights (95th percentile) | as they were | as they were |
| the middle (median) | from about 0.50 to 0.36 | to 0.27 |

`scripts/web-checks/voidgarden_contrast.py` measures them on four stills, with the pace, the sizes and what is built when;
`node/voidgarden-contrast.mjs` the maps' sizes and that all of them are freed, `node/voidgarden-one-colour.mjs` the table above over
fixture songs. The browser check also holds that a live break reaches the picture and that a hue picked again turns all the way.

## Debug words

`?vg-debug=contrast:off` leaves the picture as it came, `contrast:all` keeps every colour whatever the song does and `contrast:one`
keeps one. A check that measures the scene itself loads its page with `contrast:off`.
