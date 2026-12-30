# Void Garden: the endless zoom in a build

While the music builds, the scene holds a copy of itself in a thick glass drop, and that copy another. The view falls in, a lunge a
beat, faster and turning. On the drop a deep copy becomes the next scene and is thrown out over the screen: a world change with no cut.

`vj/zoom.js` is the fall as numbers (pure), `vj/conductor.js` begins and ends it (`V.warp.kind` is `zoom` for as long as it runs,
`V.zoom` its state), `layers/zoom.js` hands it to the post chain and `tsl/zoom.js` draws it.

## When

One draw a build, from a stream of its own. A build falls at Full motion, with the `vjfx` rung on, with no city, blobs or molten ground
in the visit, and only to a world of another kind with other colours, never the plain sea nor the mirror, which is nearly empty at
first. The world and the pass are prepared at the build's first tension and the fall begins once both have compiled, so nothing compiles
in a frame that shows it. Over 44 to 90 synthetic tracks a fall lasts 6 to 9 bars and always meets its drop. A frame longer than a
second ends it, as it ends every effect of the VJ.

In a fall nothing else plays: no hit, moment, swap or cover, and the lens, glitch and tape accents and the veil ease away in 0.35 s (what a weak link
does to the picture stays). A drop's own sequence starts on the downbeat after the throw.

| What happens | What the fall does | The world |
| --- | --- | --- |
| the drop | throws the new scene out so that it stands on the next bar line, past its size once and back | changes |
| a drop in a scene under 12 bars old | the same throw, with the scene itself in the drop | stays |
| no drop: the build turns to a groove, or the scene reaches bar 22 | lets the new scene down over two bars from a phrase bar | changes |
| up to 1.3 s of silence | hangs, then goes on | - |
| a breakdown, longer silence, a pause, Calm, a new track's fade | goes to the nearest whole copy while the glass thins away | stays |
| a page hidden and shown, Still, a new track's scene | is over at once | stays |

## What is drawn

The pass reads the finished picture and draws nothing of the scene twice.

- A copy in a drop is smaller than the picture at all times, so it is sharp however late in the fall. Only the scene behind the drops
  is enlarged, 1.38 times at most: it slows down once a drop has passed it, as what is farther away does. It is read with a
  Catmull-Rom filter.
- The copy's alpha is the depth. A drop comes toward the camera through the scene's depth, hidden by what is nearer than it;
  where it dips into the ground the light it gathers lies along the line. From 42 % of the picture's size it is in front of
  everything, so it is whole between narrow walls too; a throw comes out in front from the start.
- A light stands at the heart of the fall and grows with the build. Its shafts lie along the way of the fall and come with the
  copies, and what stands near is dark before them. The scene behind the first drop darkens as the drop comes, so the glass is the
  subject also in a dim scene.
- The glass bends the picture toward its rim with the colours apart, mirrors the scene in its bevel, takes the light from above on its
  shoulder and gathers it at its foot, and shades and lights what is round it.
- The speed is two passes of 4 reads, 16 even steps along the way of the fall, so a thin line smears and does not double. The drops
  take three quarters of it and the scene behind 40 %, so the glass stays the subject.
- When the world changes, the old picture is held; every copy above the new one shows it.

| Form | Passes | Reads a pixel (scene behind + a drop) | Drops | Targets of the canvas's size | Textures a pass |
| --- | --- | --- | --- | --- | --- |
| no fall coming | 0 | 0 | 0 | 0 | 0 |
| full, slow | 2 | 2 + 5 + 5 a drop | 4 | 4 | 2 |
| full, fast | 4 | the same + 8 | 4 | 4 | 2 |
| light (`drift` under 1, `post` under 1 or no second bloom; so a phone) | 2 | 2 + 5 + 3 a drop | 2 | 2 | 2 |
| `vjfx` off | 0 | never picked | 0 | 0 | 0 |

Two of the targets (the picture and the held one) carry mip levels. On one desktop card at 1280x720 a fall adds 1 to 4 ms to the 6 to 26 ms
its scene takes by itself, on both renderers (read with the card's clock floating, so a rough number). A phone has not been measured.

## The numbers

All in `ZOOM` (`vj/zoom.js`) and at the head of `tsl/zoom.js`.

| Number | Value | Why |
| --- | --- | --- |
| share of builds | 1 in 4 | about two an hour, as a scene with another big show has none (`vj/turns.js`) |
| a copy in its parent | 0.4 | smaller leaves an empty way between copies, larger reads as rings |
| falls a beat | 0.1 to 0.65 | hangs at first, a copy every beat and a half at the drop |
| time counts as full tension after | 40 beats | a build whose tension is misread still hurries |
| heart's light | 0.35 to 1 | there from the start, whole only at full tension |
| scene behind, darker by | 36 % at most | the drop stands out; more reads as a fade |
| lunge | 2 a beat | two thirds of a beat's way in its first half |
| turn a copy | 0.14 to 0.44 | more shows the picture's corners |
| twist | 0 to 0.2 | bends the horizon near the end only |
| prepared, begun at tension | 0.15, 0.3 | the last half of a build |
| scene's bars at the start | 4 to 18 | the scene is seen as itself first, and the change comes by bar 24 |
| copy that changes | 1.4 falls away or more | it is 28 % of the screen at most as it changes |
| throw | 0.8 to 2.6 beats | what is left of the bar the drop was heard in; with less or more left it waits |
| ring after it | 1.8 beats | the weight of the arrival |
| most of a way out in one frame | 0.1 s | a picture that stood while the new world was built still throws |
| landing, closing | 8 beats, 3 beats | soft, and quick enough not to drag |
| held breath | 1.3 s | the silence before a drop is seldom longer |

`node/voidgarden-zoom.mjs` holds the nest's maths, the choice, every way out and the shaders' own text for both renderers;
`voidgarden_zoom.py` the picture and the life of the pass in a browser. `?vg-debug=warp:zoom` shows it in any music.
