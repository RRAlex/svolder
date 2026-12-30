# Void Garden: ink between two scenes

A change of scene with no cut. Drops of ink land in the old scene on the beat, sink, roll up and drag the picture along as if it
floated on water; when the world changes their hearts open onto the new scene, one after the other; then the view goes in through
the first heart, and what is left of the old scene and of the ink flows out past the edges. It is one of the VJ's warps (`ink`,
`vj/state.js`).

`layers/ink-plan.js` is the plan (pure), `tsl/ink.js` the passes, `layers/ink.js` their life on the page.

## When

One draw a scene from a stream of its own (`createInkTurn`), so no other pick moves in a scene without ink. An ink holds its turn from its start, so no other big show begins in the beats before it opens; one that a drop or a pause puts off gives the turn back. A planned ink is made and
compiled from bar 6 of the scene on; the change takes it only if it is ready, and else picks among the other warps as always.

- In a groove or a long drop the first drop lands a bar before the scene may change (`scenes.left` is 1), so the hearts open on the
  VJ's eight-bar line.
- On a drop, or at a scene's last bar, it takes two beats. The director hears a drop two thirds of a bar after it landed, so the
  hearts open a bar and a half into it. The song's memory (`vj/song.js`) knows a part that came back, not one that is coming.
- Never at Calm or Still, never without the `vjfx` rung (phones start without it), never while a city, blobs or a
  melt is on show or coming (`bigNow`), and never into a world with a city.

## What it simulates

Each step is 1/32 s, whatever the frame rate, so a seed and an age give one ink; between two steps the picture is moved on along the
flow. The water is a grid of its own speed (carried by itself, curl kept up, weighed down by the ink, freed of sources by rounds of
pressure); what the drops push out and the wash are added to it. The ink is four numbers a point: how much, which of the two colours,
the new scene's share, and the ink that lies deeper, slower and out of focus. A map says where each point of the picture came from.

The light comes from the scene itself: a small blurred copy of what lies behind, brightened by the next scene's colour in the closed
hearts. The ink takes light away by its thickness, lets some through from behind, and is lit from where the scene is brightest, less
what the ink on the way took. It has a little light of its own, so it is a colour in a dark scene too and never brown or black, and
where it is thick its colour is purer, not darker.

It touches the scene in three ways. What lies round it takes its colour and a thin glow, and the scene is darker on the side away from
the light. And in the full form each drop is a lamp that hangs in the land some way before the camera: the scene's depth gives the
place under each point of the picture and which way it faces, so the ground, a tower or a slab takes the drop's colour by its distance
and slope. The lamps come up as the drops land, on each beat and as the change comes near, and go out as the hearts open.

The stir follows what the drops move and not the wash: stirred by the wash, the water turned round at the edges and drew ink back in.
What flows in over an edge is the picture without ink. The noise that tears the hearts is read through a coarser one, because its cells
lie in rows and drawn out they were the teeth of a comb; each size of the ink's threads is read through the one before it and turned, for
the same reason. Where the drag has drawn the picture out most, the noise of the opening is even and little ink gathers on its edge.

## How it ends

- At its end nothing is on the picture (the wash has carried every corner off), and the passes are freed.
- A pause, a mute or a new shape of the picture before the change: the ink thins out and the world stays. After the change it goes
  on to its end; a new shape thins it out faster.
- A gap, a hidden tab, Still or a new track end every effect of the VJ; what is left of the ink thins out.
- A new size of the same shape (the budget's steps) goes on with the same ink: its grids do not follow the canvas.
- A compile that fails, or a lost device, leaves it not ready, and it is never taken.

## The numbers

| number | value | why |
|---|---|---|
| share of scenes planned | 0.16 | about 1 change in 13: with one big show a scene (`vj/turns.js`) more would leave the others no turn |
| rest after an ink | 3 scenes | it is not in the common draw, which keeps the other warps apart |
| drops | 2 to 4, two colours | few enough to leave quiet areas |
| first drop to change | 4 beats (2 on a drop) | a bar, the length of the phrase's last bar |
| change to end | 6.5 beats | 3.1 s at 124 beats a minute |
| a beat | 0.36 to 0.7 s | slow and fast songs keep the water's pace |
| step | 1/32 s | two frames at 60 a second share one |
| full form | water 160 rows, ink 720, 12 rounds | 18 passes a step, 4 a frame |
| ink's own light, and on a beat | 0.2, 0.12 | a dark scene's ink keeps its colour; more and it is a lamp |
| the wash's thinning | 1.1 a wash, 0.25 from the thin places | the last of it leaves as veins and nothing is left to vanish at the end |
| a drop's lamp | 11 units before the camera, reach 9; 5 times the land's own colour, at least 0.12 | the ground near the drop is lit, the hills behind it are not; black ground still shows it |
| the ink's shadow | half of what the ink takes from its own light | it darkens the scene beside it and never blackens it |
| evened out | from 2 to 7 times drawn out | below it the torn edge is what one wants to see |
| light form (`drift` spent) | water 112 rows, ink 432, 9 rounds | 15 passes a step, 4 a frame, no lamps |

## Debug words

`?vg-debug=warp:ink` leaves every scene through ink; a still of it shows the ink at its time, from the scene of its seed into that of
the next one. A seed is one ink: its drops, how they lie and how they are torn. The word runs on a weak card too, whatever the quality
ladder has shed.
