<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the room a drop gives its scene

Every drawn place answers a drop with a big move of its own ([web-voidgarden-turns.md](web-voidgarden-turns.md)), so the show steps back for it.
`vj/drop-room.js` holds the numbers (`DROP`), what each pass is (`PASSES`) and the one place that says what may begin (`V.room`). Beats are counted
from the drop's hit, which the song's seam hears (`proto/score.js` `fell`: the hit the acts count from); beat 1 is the hit.

| Beats of the drop | What may lie over the picture | Number |
|---|---|---|
| 1 to 4 | nothing: what was there goes on the hit. Light in the scene stays (`light`: the crash's punch, the roll, the rise, the flare, the strips at the edge), and so do the camera's surge and the scene's own colours | `clear` 4 |
| 5 to 8 | the drop's sequence begins, one pass at a time on a bar line, only those that leave the scene readable (`readable`: slats, sweep, ring burst, tear, freeze, drift, bullet, stutter) | `alone` 16 |
| 9 to 16 | still one at a time, and one of those that hide the scene at most (`hides`: white, black, negative, strobes, camera flash, rewind, planet, shatter, screens, inverse, blackout, wire) | `hides` 8, `hiding` 1 |
| from 17 | everything as ever; the lenses, the glitch bursts, the cover's lens and a passage the lens plays in come back here, their bars counted from here | `alone` 16 |

- **The strips at the edge** (`layers/bands.js`: the hat's bar code, the bars of a rhythm passage) lie flush to it while nothing may lie over the
  picture: none travels across, steps inwards or turns, and one that began so ends so. After that they stand where they like, beside a pass too.
- **The scene stays** 16 beats (`stays`) and then changes on a phrase of the drop (`phrase` 16: beat 17, 33, ...), whatever section the director
  finds meanwhile: what is due stays due, so a scene may pass `SCENE.maxBars` by some bars. A change under way that has not shown its new world when
  the drop falls is put off; one that has goes on without its cover. One change comes with a drop: a fall through the endless zoom throws its
  new scene out by the second beat line (`thrown`), since that throw is a drop's own move.
- **A form's change** (`U.form`) keeps out of the first 8 beats (`form`): one that is due waits, one on its way stands still. How far it will go
  (`U.far`) is heard where the music changes, not where it begins.
- **The count** begins again with a second drop, and is over with the drop, in a break and in a silence longer than a breath. A song in which no
  drop is heard never has a room, and neither has a VJ that is given no seam: both look as they would without one.
- **What the user asks for** never waits: `S`, `N`, `E` and the debug words work at once.
- **A dense song** (a drop every 16 bars) keeps its share of the passes within a fifth, because they move and are not left out: a moment that
  opened beside the first hit comes beside a later one, a lens's passage waits for its 8 bars, the cover's lens comes back with the bars it had
  left, the grids of the lenses and the bursts begin on beat 17. The lenses lose the most (about a fifth), as they never come one at a time.
  The harness `node/voidgarden-drop.mjs` prints each kind's share with and without the room; `--list dense` prints every pass with its beats.
- **A drop may be lent** (`room.lend(name)`): the light that stands in a place (`proto/lights-live.js`) has every second drop at most from the hit until it goes. For
  everybody else it is then as in the first four beats, and the scene and its form stay. A rush the camera carried into the drop ends with the bar,
  and the camera makes no turn of its own. Another drop, a break and the light's own end give it back.
- **The light of a place** plays in every song with a beat (`proto/lights-pick.js` has the numbers): in drops, in builds from a third on and in a groove's second phrases, for one
  or two rounds of 16 beats, with a rest between that is short in a full song and long in a calm one; one that was cut short comes again soon. One that *leads* has the drop lent; one that goes *with* the rest takes nothing,
  plays beside a rush, a turn of the camera or a passage, and is gone half a beat after something hides the scene. It flashes on the kicks and snares as they are heard
  (`proto/lights-beat.js`): full on the hit, gone before the next. A build's light is dark on the drop's hit. The open worlds have theirs from one layer whose
  materials are made once (`layers/stand-lights.js`, the places in `proto/lights-open.js`); the ground, a tunnel's walls, the seabed and the haze take its colour
  (`proto/lights-answer.js`). It is no big show (`vj/turns.js`): it takes no other show's turn.
  For looking at a drawn place, `?vg-debug=lights:auto` or `lights:<bars|frames|panels>`, with `-<form>` and `-<move>`
  after it, stands the light there for good, and `lights:live` brings it with the music (`proto/index.js`).
- **A change of scene has its beat alone**: no hit begins on it, since the old scene flies on as a picture of that very moment.
