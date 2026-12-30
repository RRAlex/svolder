<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the rhythm

At a song's peaks the overlays play the beat: they come, change and go on it, in short passages with rests between them. Most of a
song has none. `vj/rhythm.js` plans the passages on the bar lines of the director's count ([the live VJ](web-voidgarden-vj.md)), and `layers/lens-rhythm.js`,
`layers/objects-rhythm.js` and `playAt` in `layers/bands.js` draw them with what is there already.

## A passage

| When | Length | What has to be true |
| --- | --- | --- |
| a drop | 4 bars after the camera's rush over its first bars; without a rush 8, or 4 when it is heard late or little of the share is left | the director hears a drop, the music has not fallen since |
| a groove | 4 bars, the second half of an eight-bar phrase | dense and loud for two bars, no build, break or intro, and no rush of the camera due before its end |
| a build | its last 4 bars (or 2), the last beat empty | the level, the brightness and the hits rise for four bars, and the camera cannot rush yet (it plays most builds itself) |

- **One leads**: the lens, the objects or the side bands, in turn, in an order of the song's own; where the scene shows no objects (a
  tunnel, the drawn lands and places) the other two take turns. The others leave a beat before the
  first cue and stay away until the clean bars are over. Two answer each other, one on the first beat and one on the third, only in
  the strongest passages and in a few of a song (the table of strengths).
- **A figure** is one or two bars that repeat, with a turn in every fourth: on the one; on one and three; on the snare; three, three and
  two eighths; the kicks as they were heard; four on the floor for two bars at most. The figures the drums fit are weighed, the seed
  picks, and none follows itself often.
- **The figure is the place.** A passage has one lens style in one shape, one object, or one band pattern, and it takes two places in turn;
  its turn is a third, larger one in the middle. The colour and the thing hold, so what the eye follows is where it is.
  The bands wear the scene's own light in a passage, the land seen between their bars (`tsl/bands.js`: `INK_GRAIN` 3, bars three times
  as large, so that they read as bars and not as noise; `INK_GAP` 0.6 and `INK_ALPHA` 0.88, strips of light and no dark slab). Nothing bounces besides, and nothing travels once it is there. In a picture taller than wide the lens's two places are one above the other.
- **An object leads only when it is found at once**: large, whole and bright in a full picture. The thin ones and the small ones (dancers, the
  mirror ball, the jellyfish and others) stay what they were, a part of the scene. It stands along the view, inside the picture's own shape, as large to
  the eye at any distance, and is raised until no land between covers it.
- **A cue** starts before its beat and is over its size on the beat. It leaves faster than it came. It grows, opens like an iris, is
  sliced in, is flicked over from the side, or splits in two.
- **After it** the picture is clean for a bar or two.
- **The strongest waits**: a song's first drop is held back; a later one as loud as any before it is the strongest.

At Calm only the objects play, in drops, without overshoot: the lens and the bands draw nothing at Calm, so a scene that hides its objects has
no passages there. At Still, in a still of a seed and with `rhythm:off` there is none of it.

## The numbers

All are proposals. `RHYTHM` and `STRENGTHS` in `vj/rhythm.js` unless a file is named.

| Number | Value | Reason |
| --- | --- | --- |
| `bars` | drop 8, groove 4, build 4 | a phrase, half of one |
| `inBeats`, `inS` | a quarter of a beat, 0.07 to 0.125 s | about a sixteenth: seen as a hit, long enough to be seen moving |
| `outS` | 0.07 s | faster out than in |
| `over`, `settleS` | 16 %, 0.17 s | weight without wobble |
| `cutFrom` | 0.4 | a cue that takes over does not start from nothing, so the picture has no hole between |
| `gapS` | a third of a second | never more than three changes a second |
| `share`, `bank` | a third; 12 bars at most, 8 at the start | the part of a song passages may take, saved up while none runs; a build and a groove leave 4 bars for a drop |
| `hotBars`, `hotLoud` | 2 bars, 0.3 | a groove is hot for a while before it is played |
| `power` | build 0.5; groove 0.4 to 0.7; first drop 0.6; later 0.7; biggest 1 | the strongest figure waits for the biggest drop |
| `asLoud` | 0.94 | a drop this close to the loudest before it counts as the biggest |
| `plainBelow`, `fourFrom` | 0.4, 0.6 | weak passages play the plain figures; four on the floor needs a strong one |
| `rise`, `riseBars` | 0.1 over four bars, 3 of 4 rising | a build is a rise that goes on, not one loud bar |
| `phrase`, `silentS`, `heardFrom` | 8 bars from the last drop, or from where the music (a level over 0.02) began after 1 s of silence | where a build ends is an estimate: the end of the phrase |
| `landed` | 0.46 | a drop that was expected and does not come within three beats ends its passage |
| `apart` | 8 bars | two passages never start closer than this, but a build and its drop |
| `late` | 5 bars | a drop waits this long for a moment or a world change to end |
| `fallen`, `topS` | 0.8, 0.6; 20 s | nothing opens when the music has just fallen, and a passage does not play on alone |
| `risen` | 1.12 | a drop heard long after it came is the one the last passage played, unless the music grew |
| `firstBar` | 8 | a song shows itself first |
| `rushRest` | 8 bars | the camera's rest after a rush at the least (`flight-gait.js`): the only bars in which a build or a drop surely brings none |
| `rushWait` | 5 beats | a drop's passage waits this long for a rush that may come; when none has, it opens |
| `rushLoss` | 1 bar | a drop's passage may open where a rush could take its last bar: it leaves on a beat then, and three bars are better than none |
| `heard` | 0.5 | an eighth has a hit when it had one in half of the last bars |
| `ONE.keep` (`vj/downbeat.js`) | 0.975 a beat | about 10 bars of evidence for the music's one |
| `ONE.notes`, `sound`, `snare` | 1, 2.2, 0.05 | a new chord and a new sound begin on the one; the snare only says which pair; notes count only as far as a chord is heard, since under drums alone they are noise |
| `ONE.stops` | 0.25 | a bar often ends on an empty beat before the music comes in on the one |
| `ONE.lead`, `least` | 1.25, 0.25 | the one does not flicker |
| `ONE.move`, `enough`, `doubt` | 0.3, 1.5, 0.4 | how sure the count has to be to move; the evidence that makes it so; what is left of it when the place may be lost |
| the lens's size (`layers/lens-rhythm.js`) | 0.27 to 0.33 of the height, the turn 1.3 times | seen at once, the scene still around it |
| `UPRIGHT` (`layers/lens-rhythm.js`) | 1.45 widths, 0.4 across, 0.95 up | on a phone held upright a circle sized by the height would cover the whole width |
| the objects' distance (`layers/objects-rhythm.js`) | 54 to 62 units and the flight's way, 150 at most | nearer than any object starts by itself, never flown through |
| `CUE` (`layers/objects-plan.js`) | aside 0.55, foot 0.8 to 0.3 under the middle, 5 places of land asked, sized at 62 units | two places far apart and both wholly in the picture |
| `CLEAR_S` (`layers/objects-plan.js`) | 0.4 s | the objects on show are gone before the first cue |

| Strength (`rhythm:` word) | Passages | A groove's after another groove's (`every`), after any other (`after`) | Clean bars | Two answer from (`answers`), in (`pairs`) |
| --- | --- | --- | --- | --- |
| `gentle` | drops, the plain figures | none | 2 | never |
| `middle` (default) | drops, grooves, builds | 16 bars, 12 bars | 2 | power 0.9, the biggest drop; 2 of a song |
| `lively` | the same | 8 bars, 8 bars | 1 | power 0.55, every drop and a loud groove; 4 of a song |

The camera's rushes leave few gaps, so lively mostly plays in the same bars as middle. It is told from it by two things answering each other:
in a drop one on the first beat and one on the third, in a hot groove one with the kick and one with the snare (`trade`). That is more to see
and no faster than middle's own figures: at 124 beats a minute the answer changes about 70 times a minute, the trade and the snare's figure at most 124.

## Who else has the picture

`out.left` is the bars left until the running passage ends, 0 when none runs. The input `hold` is "not now": no passage opens while it is
set and one that runs leaves on the next beat; the bars it did not play are free again, and a drop that was cut before the half of its passage has it
when the hold is over, unless the music has fallen by then. The input `power` (0 to 1) caps how strong a passage may be. `scene-wire.js`
hands both in (`rhythmIn`): a rush of the camera (`V.rushLeft`) and a big show (the folding ground, the cover's lights and landscape) hold.

A rush never waits for a passage, so a passage makes room: the camera rushes on a drop as soon as it has rested, and a passage that
opened there would be cut after a bar. The drop's passage therefore comes a bar after the rush, a build has one only where no rush can come yet,
and a groove's keeps clear of the rush a groove brings by itself. A song with short choruses gives most of them to the camera.

A crazy moment, a warp, a journey or a drift holds passages back by itself, and while one runs under a passage (a drop that changes the
world) the passage is silent and goes on with its next cue. The live VJ rests while a passage runs and in the clean bars; a drop's
sequence keeps its opening hit and its middle one.

While the song's own loop has the picture ([the pattern](web-voidgarden-pattern.md)) there is no passage. A drop's first bars belong to the scene ([its room](web-voidgarden-drop.md)): a passage the lens plays in is gone on
the hit, its bars free again, and the drop's own with a lens opens on beat 17. The bands at the edge and the objects of the scene play from the hit on.

`out.song` hands on what the rhythm hears of the song (the music's own one and how clear it is, how likely a kick and a snare is on each eighth, the
level now and of late): the drawn places play from it ([web-voidgarden-turns.md](web-voidgarden-turns.md)).

## What it cannot know

The analysis hears the past. A drop with no build before it is known within its first bar, so its passage opens one bar late, on the
next downbeat. A chorus of eight bars that a rush takes has none. The end of a build is an estimate; when the drop comes elsewhere the passage ends after a bar. Where nothing in the music
says which beat is the one (the same bar over and over from the first second), the count's own bar line stands until a part changes.

## Ready in time

The next passage's lead and looks are known when the one before it opens. The lens's style sets for it (`lens.ahead`) are compiled
beside the running frames as the lens's own next pick is; the objects are of the kinds the plan draws with its own lights; the
bands' pattern is part of every lens composite.

## Measured

At middle, with the camera's rushes: passages take 12 % of the house song, 9 % of drum and bass, 8 % of hip hop, 3 % of rock, none of the
ambient song and the ballad (the rushes take 34, 29, 36 and 60 % of the first four). Cues are at their size within 5 ms of the beat on average and
11 ms at most in the harness, within 8 and 18 ms on a page stepped at 30 pictures a second. A page with passages builds no more pipelines
(WebGPU) or programs (WebGL2) in its running frames than the same song has with `rhythm:off`.

## Checked by

`node/voidgarden-rhythm.mjs`, on six made-up songs (house, drum and bass, rock, hip hop, ambient, a ballad) through the real features,
director and live VJ: the share, the rests, one lead at a time, three changes a second at most, the downbeat wherever the listening
began, each entry against its beat, the hold, the camera's own rushes (`flight-gait.js` runs beside it), the objects' and the lens's places in
wide and upright pictures and over a ridge, and that a step makes nothing.
