# Void Garden: what takes turns

Which places a live set may show and which big show a scene may have. The worlds are in
[web-voidgarden-worlds.md](web-voidgarden-worlds.md), the forms of the drawn places in [web-voidgarden-forms.md](web-voidgarden-forms.md), the
conductor in [web-voidgarden-vj.md](web-voidgarden-vj.md); the case list is `node/voidgarden-turns.mjs`.

## The drawn places

`proto/places.js`: the eight drawn lands (`waves pipes grooves garden clouds whirl stairs arches`,
hosted by the ground) and the five drawn kinds of scene (`sea2` by the sea; `instrument cave machine library` by the tunnel). A place
is a kind of world beside `WORLD_KINDS`; what the other layers read (`ctx.world.kind`) is its host's, and `ctx.world.place` names
it. `placeOf` gives a world of the set its place from the seed alone (never world 0 of the first set), and the pick takes one only
among `director.state.places`: the names whose code has come (fetched one after the other once the page has drawn 120
frames; a page's first scene may be any of them, `loadPlace` fetching that one before the first draw), none while the address holds one world or land, and none at the last step of the budget. In the pick the kinds share the
weight of the other abstract worlds, and a visit to the ground is a drawn land with the chance `PICK.drawnLands` (0.48), so land
visits stay a quarter of all and about half of them are drawn. The place seen longest ago is the likeliest; none comes back
within four scenes, no sea follows a sea, and the neon mood (`NOT_AT_SEA`) is never a sea's, at its start or later. A plain ground,
mirror or sky is looked for by what it should carry (`PICK.carries`: the liquid blobs, a city, one that folds, the cover's
lights, the cover's landscape, or nothing), so each has its turn. A drawn place draws no atmosphere by lot
([web-voidgarden-atmospheres.md](web-voidgarden-atmospheres.md)): it has an air of its own, and takes in [a guest](#the-guests-of-a-drawn-place) when the music calls one. The words `land:<name>` and `world:<name>` still show one place for every seed.

## How a drawn place plays the song

One seam for all of them, `proto/score.js`: how far a build is, the drop and its age, the last downbeat's, how deep a break is, the breath a
song holds before a drop, the beat and the bar of the phrase, and the last kicks, snares and hats. The page has one (`ctx.score`,
stepped by the world runtime in every world), so a scene that begins in the middle of a drop knows of it; the kits hand it to a place as
numbers (`update`'s last argument) and as uniforms (`U.play`). Nothing is measured there: the parts are the director's and the
live VJ's, the hits, the level and the music's own one the rhythm's (`out.song`,
[web-voidgarden-rhythm.md](web-voidgarden-rhythm.md)). What is put together from them:

- **A drop** begins on the kick that ends a breath, on a kick far louder than the seconds before it at the end of a build, or when the
  director calls one; in the middle of a build its call needs such a kick too, for a hole in the frames looks like a drop to it. The
  count starts on the drop's own hit, whatever the bar line said.
- **A break** is the level fallen or the drums gone for some beats. Music that never had a beat is quiet, and no break.
- **An expected hit** is told up to 0.24 s before it sounds, when the bar has had one there: a move can end on it.
- **The log**: while the VJ holds the time, jumps back or runs it backwards, the numbers are those of the frame's time.

**The library** (`proto/kind-library.js`, its pages in `proto/library-pages.js`) is the first that plays. 420 pages, each frame's places worked out on
the CPU from the song's clock and the seed; the draw is one instanced mesh and no material is made again for a part.

| Part | The pages | The hall |
|---|---|---|
| Quiet | 110 drift | as it was |
| Groove | a kick is a gust that runs down the hall at 170 units a second, a snare turns every other group over, hats shiver some; a figure every 16 bars | the shelves breathe with the gust |
| Build | on each beat the next shelf gives its books' pages; they wind into a spiral round the flight, tighter and faster | the lamps go out one by one, the day dims |
| Breath | the spiral stands and draws in | dark |
| Drop | it bursts on the hit; then, figure by figure, a ring, an arch, a wave, wings, and once in eight the sheet with the cover | each bar the shelves throw their books out as a wave |
| Break | they hang and sink, one turns slowly near you | dim, the beams wide |

A figure is whole on its beat (its way there is the 1.1 beats before), never comes twice running, and the song picks the next one
([which figure comes](#which-figure-comes)). Nothing comes
nearer than 5 units to the camera or stands before the centre piece. In Calm the figures stay twice as long and come softly; at Still, paused and muted
the pages drift. A figure is a place and a turn for page number `i`, so another place can use the same ones. The harness is
`node/voidgarden-plays.mjs`.

**Places played in strokes** (`proto/acts.js`). A stroke is a moment and what is struck on it, planned 1.3 beats ahead in a build and a drop so that
a move can end on it, and moved along with its hit in a groove. The song picks a drop's figures ([which figure comes](#which-figure-comes)), each as long as the score says (`figureAt`): 4 beats (`SCORE.turn`) while the song is loud and dense, in builds and from a drop's hit,
8 (`SCORE.calm`) while it is calm (quiet, a break, a sparse verse), and twice that in Calm. The reading has to hold 4 beats before it counts, a figure
keeps the length it began with, and a new one always begins on a bar's one. What needs a memory is kept in a log, so held time holds a place and time that runs back takes it
back. Each place's numbers are worked out in a file of their own without three; its drawing reads them as uniforms or a small table, and no material is made
again for a part.

| Part | The great lute (`proto/lute-play.js`) | The cave of light (`proto/cave-play.js`) | The stair falls (`proto/stairs-play.js`) |
|---|---|---|---|
| Groove | hammers fall on the kick (low strings, left of the bowl) and the snare (high, right), light runs from each along its string and the threads under it into the wood | the river's light runs ahead on the kick; the crystals of one bank and then the other answer the snare | a thicker sheet goes over edge after edge and lands ahead of you on the kick; the snare rings light in the pools, left and right |
| Build | the day goes out; string after string begins to sing, its hammers rolling faster | the light goes out from the far end toward you, a step a beat; more and more glow worms, and the river mirrors them | the water runs backward: a wall a beat it is drawn up and leaves dry stone; the pools fill with light, the day sinks |
| Breath | hammers stand under the strings, dark | the worms alone | dry stone, light in the pools |
| Drop | every row at once, the day is back down the whole hall; then steps, answer, cross, run, sweep, fan, the rays of the roses swinging as each begins | one wave from under you out through the river and up the walls; then river, crystals, shafts, rings through the rock, or the roof | all of it comes down, edge after edge; then a wave down the stairs, light up them, every other step, side and side, or stop and go |
| Break | the hammers hang, one string swings wide and slow over you | the worms' threads swing slowly, one shaft of day | the water stands in the air: strands hang, drops stand over the pools; the first beat after lets them fall |

The falls of the stairs run on a clock of their own, the song's time and what is added to it: it runs back in a build and stands in a break. Music
without a beat, Still, paused and muted leave all three as their bands move them. The harness is `node/voidgarden-acts1.mjs`.

**A row of acts** (`proto/act-row.js`): what a drop is in a place that takes one great shape after another. It says which act it is and how far the
next has come, from the drop's number and the beats since its hit: the first on the hit, each next whole on its beat as the score
counts the figures, the one the song calls for. It keeps the place's own sums (how far the water has turned) in a log beside the song's, so held time holds
them and time that runs back takes them back. The harness is `node/voidgarden-acts2.mjs`.

**The whirlpool** (`proto/whirl.js`) is one row of numbers at a moment, its pose, and the parts and the acts are poses it moves between. The water's
level at the camera's own ring is the same in all of them, so nothing comes up under the flight.

| Part | The water | The light |
|---|---|---|
| Quiet | the funnel, as it lies there | in the throat |
| Groove | each kick is a ring that runs down the throat, the turn goes on in pushes on the beat | a snare tips every other lantern |
| Build | faster, deeper | shrinks to one burning point, the day dims |
| Breath | stands | the point holds |
| Drop | the throat comes up as a mountain, throwing its water high; then, as the song calls them, a wheel of standing arms, terraces, a crown of water, the deep throat, the mountain | on top of the mountain, in the crown, a pillar over the throat |
| Break | flat and dark | the lanterns lift off the water, one close by |

In a drop the middle comes to where the camera looks while an act lands, so it is in the picture on a phone too, and then stands. The
height the flight asks for ahead of it leaves out what stands in the middle, which it never reaches.

**The frozen waves** (`proto/waves.js`) keep their own clock: the water's seconds go in pushes on the beat and stand in the breath. The tall seas of the
acts begin behind the centre piece (`AHEAD`), and a lip that goes over into a tube's roof is torn open (`MOUTH`), so the way is never shut.

| Part | The sea | The light |
|---|---|---|
| Quiet | the waves, as they lie there | through their crests |
| Groove | each kick lifts a crest and runs off along it, on the other side each time | runs with it through the water |
| Build | both seas rise and come in, their lips lean over the way | goes out of the day, stays in the crests |
| Breath | stands | stands |
| Drop | both seas fall and throw their water up over the crests; then, as the song calls them, the tube over the flight, two walls that stand apart, arches one behind the other, single peaks, the fall | leaps with the fall, then through what stands there |
| Break | flat, and one great wave far out | in that wave |

**The clock tower** (`proto/kind-machine.js`) goes by its own sum of steps, each done on the beat; in music without a beat by the kit's.

| Part | The works | The light |
|---|---|---|
| Quiet | as they go there | the day through the clock faces |
| Groove | a step on each beat, a snare knocks them back a tooth | runs through the pipes with the kicks |
| Build | two steps a beat, then four; the hands of every clock close on twelve | the day goes, the pipes glow |
| Breath | stands, every clock at twelve | nearly none |
| Drop | the works run free and throw sparks; three bells ring over the way, one on each beat; then, as the song calls them, the stair (the wheels climb and fall on both sides), the sphere (the toothed rings turn round the centre piece), the window (a clock of coloured glass that goes on by an hour a beat), the sun that goes round the tower by an eighth a beat, the bells | the day at once; each stroke's light runs down the hall; the window throws its colours on the walls |
| Break | rest, a row of pendulums swings like one wave | half dark |

A wheel of the stair keeps to its own side and is home again before the flight comes by. What an act does not use has no instances.

**The arches** (`proto/arches-play.js`) and **the clouds** (`proto/clouds-play.js`) are rows of poses too. All four builds of each play the same
acts: the arches are laid of the same stones in every build, and the cloud is one sheet.

| Part | The arches | The clouds |
|---|---|---|
| Quiet | as they stand | as they lie |
| Groove | the kick swings lines and bridges to one side and the other and runs out over the water as a ring; the snare's light walks on from arch to arch | a kick is a light deep in the cloud, a snare a stroke of lightning; they walk left, right, ahead |
| Build | more stones leave their place on each beat and hang in the air, the day goes | the cloud rises in steps on the beat until only what is highest stands out, the day goes, the lightning comes close |
| Breath | the lines stand | the light holds |
| Drop | all of them are back in their arches, the next one ahead on each beat; then, as the song calls them, the great arches are rings that nod, tall points, suns of stone rays, a winding stair, light in their joints | the sea tears open along the way to the far end within a beat, over the lit land; then, as the song calls them, walls beside the way, round islands, rifts across, rollers with light on their crests that go on by one a beat |
| Break | fires low, stones hang over still water | a flat sea of milk with one light in it |

What a play adds to the cloud's height is in `folds` for the flight and once more in the drawing; holes are not told to the flight, so it never dives
into one. The harness is `node/voidgarden-forms1.mjs`.

**The swarm** (`proto/swarm.js`): some hundred bodies that fly as one, for a place that is full of small things. A figure is a pure function of a body's
own numbers and the place's clocks: ball, burst, ring, streams, wall, spiral, wheel, flock, and those a place adds. The bodies go from one to the next
all together, whole on the beat; each keeps to the room it is given and swings round the camera. The numbers are worked out once a frame and read from a
small texture, so a body's drawing knows nothing of the figures, and held or run back it is where it was.

**The giant garden** (`proto/garden-play.js`) and **the sea** (`proto/sea-play.js`) play with it, the same acts in every one of their four builds.

| Part | The giant garden | The sea |
|---|---|---|
| Quiet | the seeds on their heads | three schools, as their form has them |
| Groove | the kick is a gust that runs down the stems, the snare lets dew jump beside the way | the balls of fish open on the kick, the jellyfish beat and light on the snare |
| Build | grass, caps, leaves or umbels bend together over the way until it is a tunnel; the day goes, the heads swell and glow | the fish come from everywhere into one tight, fast ball, and the light draws together into one shaft on it |
| Breath | the glow holds back | the ball stands |
| Drop | every seed leaves at once and shoots up; then, as the song calls them, three flocks, a wheel ahead, two streams, a spiral round the flight | the ball bursts; then, as the song calls them, a ring round the flight, two streams, a wall that opens for you, a spiral |
| Break | they sink slowly, one drop of dew hangs near with the sky in it | a single great ray passes overhead, the fish are far off |

What bends in a build closes over the way only where it is higher than the lane's roof; what is low or broad comes to the lane's edge. A drop is
dusk over the snow, and a little of it under the mushrooms and over the pond, so the seeds are what shines. In the deep the fish, the great ray and the kelp that stays from a change have lamps of their own.
The harness is `node/voidgarden-forms4.mjs`.

### Which figure comes

`proto/figures.js` picks the next figure of a drop in every drawn place, when it is first asked for (up to 1.3 beats before it begins). Each figure names two
things to hear, as the forms do, and the one that fits the last beats best comes:

| Place | What calls each figure |
|---|---|
| the frozen waves | `fall` a loud, bare kick; `tube` long, dark bass notes; `parted` heavy and without hats; `arches` many hits, and quick; `peaks` bright and full of hats |
| the ice pipes | `ring` a clear tune over few drums; `steps` a melody that rises, a quick song; `gate` a heavy, bare kick; `walls` long, dark bass notes; `fan` bright and full of hats |
| the grooves | `down` loud and heavy; `comb` many hits, and quick; `dots` bright and full of hats; `roll` long bass notes and no hats |
| the garden | `rise` a melody that rises, a song that swells; `flock` a clear tune over few drums; `wheel` a heavy, bare kick; `streams` many hits, and quick; `spiral` bright and full of hats |
| the clouds | `tear` bright and loud; `canyon` heavy and in minor; `isles` the snare leads, many hats; `rifts` many hits, and quick; `rollers` long bass notes and no hats |
| the whirlpool | `mountain` a melody that rises, loud; `wheel` many hits, and quick; `terraces` a clear tune, and a snare that leads; `crown` bright and full of hats; `throat` heavy and dark |
| the arches | `stand` a clear tune over few drums; `rings` many hits, and quick; `spires` a melody that rises, in minor; `suns` bright and full of hats; `stair` a heavy, bare kick |
| the deep | `burst` a loud, bare kick; `ring` long bass notes and no hats; `streams` many hits, and quick; `wall` heavy and dark; `spiral` bright and full of hats |
| the clock tower | `bell` a bare kick without hats; `stair` a melody that rises over many hits; `sphere` long, heavy bass notes; `face` a clear tune in minor; `days` bright and in major |
| the great lute | `steps` many hits, and quick; `answer` the snare leads; `cross` long, heavy bass notes; `run` a bare kick without hats; `sweep` a clear melody that rises; `fan` bright and full of hats |
| the cave of light | `flood` long, heavy bass notes; `gems` the snare leads, many hats; `shafts` a clear melody that rises; `rings` a loud, bare kick; `roof` many hits, and quick |
| the stair falls | `down` a melody that falls, heavy; `climb` a melody that rises, bright; `turns` many hits, and quick; `sides` the snare leads, many hats; `halt` a bare kick without hats |
| the library's pages | `ring` a heavy, bare kick; `arch` a clear tune over few drums; `wave` long bass notes and no hats; `wings` bright and quick |
| the books between shelves | `ring` a heavy, bare kick; `wheels` many hits, and quick; `stair` a clear melody that rises; `star` bright and full of hats |

What is heard: the measures of the music over the last 2 beats (`mood.js` `lately`) as places among real songs, who leads the drums, how many hats fall, whether
the melody rises or falls (`arc-tune.js`) and whether the song is louder than at the last figure; the drums over the last 8 beats and never from before
the drop's hit. A figure that was not shown for long gets more likely (as many figures as the place has count 0.5, where a perfect fit counts 1), so
a song that goes on as it began still shows all of them and none has much more than twice its part. The last two never come again at once (in a place with four figures the last one). The seed
parts only two that fit within 0.015, and decides while the song is not known: over 45 real songs two visits show the same figure nine times in ten.

A choice is kept with the drop's number and the figure's, the last 64 of them, so held time holds it and time that runs back shows it again. The side a
figure begins with (which strings, which bank, which way a wheel turns) is the side that is louder; where both are alike the low or the left in a deep song, the high or
the right in a bright one, and the seed where it is neither. The harness is `node/voidgarden-figures.mjs`; it prints how often each figure comes.

## The song's character

`proto/mood.js`, stepped by the score and kept in its log (`song.mood`; the uniforms `U.play.mood`: bass, bright, dense, loud, and `U.play.tone`:
tempo, minor, tune, hum): eight slow numbers from 0 to 1 that a place chooses by. Each looks back over two bars. Half of it is what the
sound is among all music, half where it lies in the song's own range so far, so two songs differ and so do two parts of one song.

| Name | What it is | From |
|---|---|---|
| `bass` | how heavy the low end is | the features' bass |
| `bright` | where the sound's middle lies | the spectral centroid |
| `dense` | how many drum hits fall | the director's kicks, snares and hats |
| `loud` | how loud it is | the features' loudness |
| `tempo` | 70 to 174 beats a minute | the director's tempo |
| `minor` | 0 major, 1 minor, 0.5 while the key is not known (`key`: how sure it is) | the harmony |
| `tune` | how clearly chords are heard | the harmony |
| `hum` | how much bass goes on between the beats | the least of the bass |

`mood.sure` grows over the first eight bars that sound; until about five of them the seed's own numbers stand in for the music's, as they do in
silence and at Still. A bar counts from the eighth kick on. Where no kick has come for `SCORE.plain` (8) beats the music counts without one: every beat
while the beat finder has a tempo, so snare and hats, or strings in time, are known about as fast as a song with a kick (17 s at 120); with no tempo one
beat a second (`SCORE.plainS`), so a voice or a pad is known after about 34 s. Silence, a pause, a stream that stalls (`SCORE.stallS`) and the gap between two songs count
nothing, a new song begins from nothing, and the tempo the song before left is not taken for one's own. The song's own range takes in bars without a kick only once
the song is known by them, so a short opening makes a song with a kick known sooner and changes none of its measures. The harness is `node/voidgarden-known.mjs`.

The forms of a place, and what in the music brings each, are in [web-voidgarden-forms.md](web-voidgarden-forms.md).

## The guests of a drawn place

A visit to a drawn place may take in one guest (`proto/guests.js`): a weather the page has already, paper lanterns
(`layers/atmo/lanterns.js`) or a great flock of birds (`layers/atmo/birds.js`), as a module of the atmosphere layer. The music's measures choose it as the place is made ahead: the guest whose
call they answer best, and none where nothing answers well, so about one visit in four has none.

| Guest | What in the music calls it | Where |
|---|---|---|
| `storm` | heavy bass and a loud song; a build calls it louder still | `arches`, `clouds`, `garden` (not on a visit with its winter), `pipes`, `stairs`, `waves`, `whirl` |
| `snow` | a quiet song with clear highs | `arches`, `clouds`, `garden`, `grooves`, `pipes`, `stairs`, `whirl`, the library's `ruin` |
| `ash` | a dark, minor and rather quiet song | `clouds`, `garden`, `grooves`, `pipes`, `waves` |
| `sandstorm` | a loud song whose bass never stops | `arches`, `grooves`, `stairs`, `waves` |
| `lanterns` | clear chords and notes in a quiet song | `arches`, `clouds`, `garden`, `pipes`, `stairs`, `waves`, `whirl`, the library's `ruin` |
| `birds` | clear chords and notes in a bright, livelier song | `arches`, `pipes`, `waves` |

It is not there when the visit begins. It comes over four bars while the song still calls it, goes over four when the song turns away, and
comes back with it (`ctx.guests.level`); at none of it nothing is drawn. No place has the same guest twice running, nor have two places one after the
other. In silence and in a still the seed's own measures choose. A place that is only partly open to the sky says how far (`airy`, on its world module): it
rains in the ruin and no longer in the hall. Black and white is no weather and comes into the hall as well (`indoors`). Where a place draws its own sky a guest leaves the light alone, as nothing writes it again each frame there.
The closed rooms and the sea take none. `?vg-debug=land:garden,guest:snow` brings one to every drawn place, `guest:none` none.

## One big show a scene

`vj/turns.js`: the endless zoom, the ink, the lights that become the cover, the folding ground and the cover's landscape are one
idea each, so a scene has one at most. The conductor keeps the record: a zoom or an
ink takes its turn as it begins and counts for the scene it opens too; a layer's own show is told by the feed (`input.show`, from
`showOn(ctx)`). `frame.turns` says to every layer which may begin now; one that has been stays away for `TURNS.apart` (4) scenes.

## Who is called: the ball of mirrors or the wheel of drops

Two things play the song in front of everything else, the ball of mirrors ([web-voidgarden-arc.md](web-voidgarden-arc.md)) and the
wheel of drops ([web-voidgarden-pattern.md](web-voidgarden-pattern.md)). `vj/ball-or-wheel.js` says which of them is there, never both (`CALLS` has the numbers).

- **The ball** comes to a build that climbs from nothing, before its second belt lifts, and stays for eight bars after the drop, or two after a build that none follows.
- **The wheel** comes to a build that is high at once (it was under way before it was heard, so its drop is near) and, in any part, in the last bar before
  a drop that is known because the song was heard before. It stays for 16 bars after the drop. Where it has been away for longer it also comes on the beat
  of a drop that nobody saw coming (five minutes) and for a run of the song's loop (eight).
- **A build has one of them.** Where one cannot come the other takes it: the ball was there in the last four minutes, the wheel in the last two, the centre piece has no middle for the wheel, or no loop is known for four bars. One that is there already keeps the build.
- **They go** at once for a big show, in a pause, with another song and in a place without room, and with a break after the drop. Nobody whose time is over leaves in the bar before a known drop, and nobody stays longer than 75 s. The next one waits until the last is out of the picture.
- The other stones make room for the ball, and the song's memory does not say of that time whether they were there. The sphere, which half of the sections leave away, is there while the wheel is called.

| Real songs, 10 hours, heard for the first time / heard before | Ball | Wheel |
|---|---|---|
| times an hour, share of the time | 5.6, 3.6 % / 6.4, 3.7 % | 8.1, 6.2 % / 10.1, 7.5 % |
| with a drop in its stay | 60 % / 57 % | 60 % / 70 % |

Of all drops 68 % / 58 % have neither. `?vg-debug=call:ball` and `call:wheel` hold one of them there, `call:off` has neither. The harness is `node/voidgarden-ball-or-wheel.mjs`.

## What a page's first scenes hide

A page that opens in a cave or in space has made nothing of the land, the river or the plants. `layers/unseen.js` makes them ready
beside the picture from the 60th draw on: the layers `UNSEEN` names, in that order, one shader at a time with `REST_MS` (60) between
two: the land cache's drawings (`firstDraws`), the layer's first update with its draws compiled and not drawn, then each of its objects
in a scene of its own. The land's shaders read the cache's targets, which exist before its first update (`ensure`), and after the making
no tile counts as drawn (`forget`). A layer that shows meanwhile is left to its own frame.

Until all are made, a change keeps to the kinds of scene that need the least of what is missing (`leaveOut`, handed to every pick as
`director.state.unready`; `COST` counts a layer by its shaders): the drawn places, whose bodies are made ahead with the scene itself,
and the drawn lands stand for the ground. A check's page opens on its song's own scene, mostly the ground, and has nothing to make.
