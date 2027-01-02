<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: what a song builds

A song begins with the scene as it is, at full strength; nothing is held back for later. Then every new part of the song puts one thing on top, and it stays; the stones alone are a guest that comes and goes.
Each thing plays one voice of the music that nothing else on top plays, so the longer a song goes on the more of it can be seen. `layers/arc.js` draws,
`proto/arc-parts.js` hears where the parts begin, `proto/arc-known.js` knows them when the song was heard before, `proto/arc-plan.js` decides what comes, `proto/arc-tune.js` follows the melody, `proto/arc-build.js` lays the arches, the
columns and the stones, `proto/arc-pieces.js` and `proto/arc-threads.js` draw what is solid and what is long, and `proto/arc-ground.js` throws the light.

## The parts

The director calls a section when it is sure, some bars late, and the song's memory (`vj/song.js`) is slower still. A thing that comes with a part has to come
within its first bar, so the parts are heard apart from both: each beat is kept as 24 bands, 12 notes, 4 kinds of hit and a loudness, and after every beat the last
2, 4 and 8 are held against the 16 before them (`PARTS.sure`: a very big change is believed after two beats, a clear one after a bar, a smaller one after two bars).
A part begins on a bar line and is 16 beats long at least; a change that falls 8 bars after the last is likelier to be one, most of all while it is young (`soon`). A drop is a part on its first beat. What a song begins with is
part 1. A part heard before is known by the same measures (`same`, `nearer`), after 12 beats once more, and by the song's memory.

## A song heard before

A part is heard only once it has begun, so at a first play most things come later than its first beat. The browser therefore keeps where the parts of a song are, and
at a second play what comes with one comes on its first beat, and a drop's big hit on the drop itself. A title can lie (another version, a mix, a paused player whose
title stays), so `proto/arc-known.js` believes the record only while the music agrees:

1. **The place.** The player's place is late and rough; `songPlace` counts it by the daemon's clock as soon as the frames have told it (counted from when the page first saw
   the track it is late by the whole load of the page, many seconds on a busy machine). How loud the song was is kept for every tenth of a second in 15 steps; the last seconds that are heard are held
   against that line within 1.5 s of the told place, until one place fits and no other (`KNOWN.ahead`, `KNOWN.alike`). From then on the page's own clock leads.
2. **The first change.** The first remembered change has to be heard there, a beat more or less, by the same beat and about as big. It may be believed after two beats,
   as it is expected. Until then what is heard counts, as at a first play.
3. **The lead.** From then on each part and drop is told on its beat. Each has to be heard within the eight beats after it, and the song has to go on sounding like the
   line. **One miss** and what is heard counts for the rest of the song, and replaces the record.

A change is written down where it is biggest when one looks back at it, not where it was told (`settle`): a drop is often told up to two bars late. After a jump the
place is sought again and then leads at once; the count of things there is the one of the last play, also for a page opened in the middle, before the place is found.
What was not heard before is heard as at a first play and added; a short listen takes nothing away. No place, no length, a length over 20 minutes or another speed: no record.

**What is kept** (`vj/songs.js`): per song the places of its parts, which one comes back, what each brings, whether the guest was there, its drops, the beat there, the seconds heard, and the line. Only
numbers, about 3500 characters a song, 200 songs, the one not heard for longest goes first. The key is a 32-bit hash of title, artist and length; neither name is stored and no
time of a play is. A hash hides a name from who looks, not from who tries a list of names against it. Nothing leaves the browser. It lives beside the VJ's memory: `memory:off`
turns off both, and where `vg-memory-v1` is gone from the storage the songs go too.

## What comes

| Thing | Plays | What it is | The music that calls it |
|---|---|---|---|
| `waves` | the kick | light that runs over whatever the ground is made of, in rings, across the way or tile by tile; hoops of sparks or burning gas that come down the way where there is no ground | bass, dense |
| `rows` | the snare | columns on both sides of the way, stacks, clusters and ribs of single pieces, or two tall blades with a slit between them: each snare throws the pieces off each other one after another or drives the blades apart, the light is in the joints, in the slit and along the inner side of a rib, and it passes from side to side and down the row; in its second form each pair is joined by a tube of gas. The clusters of crystal stand wild instead of in pairs (below) | fast, loud, minor |
| `sparks` | the hats | small lights on every surface, all of them for the first bar, then others with each hat; in a room and where there is no ground splinters hang in the air (crystal in the visits whose crystals are the song's, else chips of stone or metal) | bright, dense |
| `bows` | the bass | arches over the way, one behind the other, that the flight goes through: the bass runs up them from the feet and on to the next one, lifts the stones off each other and lets the light out between them | hum, bass |
| `tune` | the melody | a tube of burning gas in the sky with a cloth of light under it that draws the melody of the last two bars; more lines in its later forms | melody |
| `moons` | the bar | great stones with a train of chips that step round the centre piece on every one, more of them in the second form, or one great ball of mirrors in their place ([below](#the-ball-of-mirrors)); they come for a part of the song and go again ([below](#the-guest)) | a drop, a part that is louder than the one before |

- **Which comes** is what rose with the part, then how much of the voice there is, then the song's mood; the seed only breaks ties (`ARC.weigh`).
- **Five stay at most** (`ARC.full`), the bar's is none of them. A new part then gives one of them its next form.
- **A part that comes back** adds nothing: its own thing steps to the front at once (a fifth brighter). In a break what plays is as quiet as the music, since every
  thing follows its voice, and it is there again with the first beat after it.
- **A drop before anything is there** brings the first thing on its beat, however early it falls.
- **A drop** has all of them on the beat at once for 4 beats, 8 at the biggest drop yet, and then they take turns beat by beat for 16.
- **Length.** The player's place and the song's length (`songPlace` in `scene-wire.js`, `frame.place`) say how much belongs where: all five by 62 % of the song (`ARC.by`).
  A song behind that adds with a returning part too, and two with a new one. A page opened in the middle, or a player that jumps on (`ARC.jump`), begins with what
  belongs there (a song heard before: with as many as it had); a jump back takes nothing away. A stream has no length and goes by the parts alone. Where nothing new has come for 96 beats the next phrase counts as
  a part; for 48 or 32 when the song is behind, for 192 when it is ahead.
- **A change of scene** keeps the count and which voices play; the next place draws them its own way (`BUILDS`, `AIRY`).

## The guest

The stones take a place in the middle of the picture, so they are not there for good (`GUEST` in `proto/arc-plan.js`): over 130 real songs a quarter of the time, two or three times a song, for
25 seconds as a rule. They come beside the five that stay, so nothing else has to go for them, and nothing else changes its colour or its turn.

- **They come** on a drop, or with a part that is as loud as the song has been (nine tenths of its loudest) and louder than the one before it: by 0.15 when they have just been there, by less the
  longer they were away, and after 192 beats with any phrase that is as loud. For 48 beats after they left nothing calls them.
- **They go** with the first part that begins once they were there for 32 beats, unless it is a drop; after 64 beats with the next phrase of 16, or after 45 seconds with the bar, and after 30 seconds where no beat is heard. It takes them a bar: they fly outward and grow small.
  They come out of nothing the same way, each time in their next form.
- **A song heard before** has them with the same parts again, from the record (`guest`: whether they were there as a part began; what calls them inside a part is heard again); a page opened while they were there has them at once. A record without it leaves it to the ear.
- **Where they are** (`ringOf` in the layer, `MOONS` in the build): on a ring round the middle of the picture, two thirds of the way to its edge, however wide the lens is. It is drawn a little to where the centre
  piece stands and begins behind it: its lowest point is the nearest, its highest the farthest, so nothing passes between the eye and the centre piece. The greatest is about an eighth of the
  picture high. Where the ground leaves no room below, a stone goes over the slopes and grows small and is gone before it would cross the middle, as a moon sets, and comes up on the other
  side. In a room they go round the centre piece close by the walls and set the same way; the size goes by the room's height.
- **What they are**: rock, crystal, metal shells round a burning core, balls of glass, gyroscopes, or the one ball of mirrors
  ([below](#the-ball-of-mirrors)). The music chooses among what the place has (`BUILDS`), the next visit has the next one. `arc:moons-mirror` and so on
  asks for one.
  **A ball of glass** (`glass`) shows the sky behind it upside down, has veils of the scene's colours in it and a small fire in its middle that is as large and bright as the bass; the way through the
  ball is followed in and out, so the fire is drawn wide and its colours part toward the rim. It comes to calm music, in all places but those of metal.
  **A gyroscope** is three rings of bright metal inside each other round a small burning ball, each hung in the one before it (`gyro` in the build). With every beat another one steps on; light runs
  round in their grooves and all of it lights up on the bar's one. It stands in the places of metal, in space, in the library and among the pipes.

## The ball of mirrors

One large ball in place of the stones, `proto/arc-ball.js` (what its mirrors do; pure) and `proto/arc-ball-draw.js` (how it is drawn): 32 rows of flat
mirrors, worked out where they are seen so that none flickers, lit by one hard light from the side the sun is on and a thin one from behind, and three spots of
light on the ground or the walls that jump with the kick. `vj/ball-or-wheel.js` says when it is called.

- **What it plays.** Its mirrors are a step sequencer: the side one sees shows a bar in sixteen steps. From below, one belt each for the bass (a long low line,
  as it is heard where the loop has none), the kick (blocks), the snare (tall bars) and the hats (ticks). What is struck lights white, turns its voice's colour
  and glows until the bar has gone by; a thin line of light walks round with the beat.
- **A build** lifts the belts off one by one (hats, bass, snare, kick), more of them the higher it builds; they circle as open rings, neighbours in opposite
  directions, and a strike throws its own a little outwards. In a quiet break they drift and come apart. A build that ends without a drop lets them sink home.
- **The drop** calls them all home within one beat, and as the last lands the whole ball flashes in the scene's colours. It arrives the same way, in pieces
  that snap together, and leaves in pieces.
- **Where it is** (`inside` in the layer): beside the centre piece, up to 29 % of the picture's height and 36 % of its width, on the ground or in the air, never on the middle.
- **In a room** (every place with walls: the two tunnels, the cave, the library, the machine, the instrument and the sea of `sea2`) it would be a speck so far
  off, so it comes to the eye (`st.close`, eased, there at once as it arrives): 47 % of the picture's height (36 % of its width at the most), to one side of the centre piece and clear of it,
  and the depth of field lies on it, in a build and a drop too (`ctx.ballFocus`, `layers/post.js`). Its flying belts may pass before the centre piece; the ball itself does not.
- **Motion Calm** halves its flashes; at Still there is no ball.

## The columns

What stands at both sides of the way (`WAYSIDE` in `proto/arc-plan.js`) would be in every picture if it stayed. It keeps its place among the five, so counts, colours and turns are those of a thing that stays, but it
is there for a quarter of the time over 130 real songs, four or five times a song, for 12 seconds as a rule:

- **It stands** while the part plays that called it, for 16 beats at the least and 64 at the most; then it goes with a bar. A drop keeps it. While nothing else is on top it stays.
- **It comes again** with that part, or with a drop, once it was away for 48 beats. The next form is given to it only then: while it is there, or was a moment ago, the part gives another thing its next form.
- **It leaves** within 5 beats, each body in its own time, straight down into the ground; in the air and in a carved tunnel, where nothing would hide it, it grows small.
- **A page opened inside a song**, or a player that jumps on, does not show it before its part comes again, or a drop.

## Drawing

Everything is made with the page's first build and never again. **Threads** are bands through up to 48 points, 80 at most, placed by a data texture and turned to the eye;
each is a line, a cloth, a glass tube with burning gas in it, a jet of water or a stream of sparks. **Pieces** are one body of 24 corners and 11 rings, 460 at most, in one
interleaved buffer: its numbers cut it to a block, a drum, a prism, a book, a rock, a ball or half a one, and say what it is made of (`KIND`: stone, crystal, metal, book, drop, rock, glass, ring; the ball of mirrors is drawn apart).
The scene's sun, sky and fog light it; the music's light comes out of its joints, cracks and seams and falls on the faces beside them. **Great pieces**, 16 at most, are the same
with a finer body, for the stones that are looked at closely; what is small or far off has a coarser one. An edge is worn at least two and a half pixels wide and mirrors evenly, so it never crawls. They are drawn before the place, which then costs nothing where they stand in front of it.

`BUILDS` gives every place three builds of each of the three: stone, metal, books, crystal, gas, water or sparks for its arches, stacks, clusters, ribs or forks of stone, metal,
crystal or books for its columns, rock, crystal, metal, mirrors, glass or a gyroscope for its stones (four to six builds). The one that fits the music best comes first (`FITS` in the layer), the next form of the thing is the next build. In a visit whose crystals are not the song's (`themes/voidgarden/crystals.js`), a crystal build is replaced by one without crystal that the thing has not (the stones go without it).
**The crystals of `rows`** (`cluster-crystal`, `WILD` in `proto/arc-build.js`) are the one build that does not keep to the places of the others. They follow each other along the way: each has a stretch of it
for itself and stands somewhere in its middle half, on a side that never goes by turns for long, near the way, further off or far back, with 2 to 7 blocks that each have their own lean and length. About
one in six is knee-high and stands near, one in 4 to 7 towers over the rest and stands back, never two in a row. The song decides how many there are (5 to 7 in view, more with busy drums), how often one
towers (bass), how many blocks they have (bright) and how far they lean (loud); it is heard when they are first drawn and holds for the visit (`WILD.by`, `sized`). All else is the cluster's number and
the visit's seed (`clusterOf`), so a cluster is the same whenever it is drawn. It comes out of the ground beyond the end of the row and goes behind the eye.

A cluster stands on what is really there (`stand`): the ground, the top of the clouds, the wall of a carved tunnel, which is farther off than the flight's own room. It looks for ground that is dry and
level and no hole (`seat`). Where the way goes over water they stand along the shore; `waves` is all water, and there they stand in it. In space they hang at several heights (`WILD.deep`). The mirror
world shows only the ground right before the eye, so there they stand closer together (`WILD.foldReach`) and down by the water. A cluster whose
ground is no number yet is asked again with the next frame. No block reaches nearer to the way than `WILD.clear` (5.8 m), or in a room than `WILD.roomClear` of its half width (0.42) where that is less,
and in a room none leaves the walls or the roof, also while the snare throws it. A shot may still fly beside the way, where they stand: a block it would pass nearer than 1.5 m goes back into the ground
while it is 23 to 3 m ahead (`LENS`, `freeOf`), the same for a snare that throws it as for one that does not.

In the second form a tube goes from tip to tip down the way, so the light is seen to run from one cluster to the next; knee-high ones are passed over. Which two it joins and how high it rises is told once
(`tie`): over the way it is `WILD.over` higher than the flight usually is there, by the land alone and never by the eye (`way`), beside it, and in space far under it, it only lifts a little. So it stays
where it is however high the flight climbs, and only the snare moves it. It comes thin, at `WILD.tube` of the reach, and its width grows with its light; where a climbing flight comes through one it is
gone (`LENS.tube`).

**The other columns** (`ROWS`, `spanOf`) have a place every 11 m at each side, 8 m in a room, and stand at two in five of them. Twelve places of the way are three stretches of three to five. Each stretch has
a group of one to three neighbours on one side, by turns that never last, and at one in three another one across the way; its last place is free, so no two groups touch. The neighbours of a group stand a
little closer together. With a bow of light over each pair the groups are of whole pairs. A group of ribs has its own height, bend and lean. All of it is the place's number and the visit's seed, so a
column is the same from far ahead until it is passed.
Every second group answers a snare, the others wait for the next one; if the picture shows none of those whose turn it is, all of them answer (`answered`, told once a hit). So while they stand, on flights to 22 real songs,
a snare is answered in the picture as often as with a column at every place (99 %).

**The eye goes clear.** A shot flies beside the way as well, where the columns stand. One that the eye would pass nearer than 2 m goes back into the ground while it is 23 to 3 m ahead (`LENS.stout`, `clearOf`),
and is whole where the eye leaves it 4 m. A rib counts with its whole bend, at rest and thrown, and slides back the way it bends, so that its end never comes down on the eye. What is passed far enough stays
until it is 5 m behind. A bow of light is not there within 3.5 m of the eye.
What made way, a column or a stone of an arch, comes back slowly, also where the eye slides off to the side right
before it: half of it is there after 0.4 s, nearly all after a second, soft at both ends (`LENS.back`, `backAgain`; by
the scene's time, so the rate of the pictures changes nothing, and nothing comes back while the time stands or runs
back). A new visit, a cut of the eye to another place and a picture without it begin with what the eye leaves then.

An arch stands at its place of the way; the bass is kept for a second (`PAST`), and each block hears it as much later as it is higher up and farther off.
The stones of an arch that the flight would pass nearer than 2 m, a few of them, grow small in the same manner before it is there; the others stand as they are.

**Light on the place** is
added by the post composite from the depth before the haze (`tsl/shafts.js`), so it falls on every place without a change to any of them: three waves, a field of small
lights, four lamps and the shade round eight feet. The waves lie in one vector and so do the lamps (`setLamp`), each worked out in one go. A lamp has no face term: the picture may be read bent there, and the slope that two pixels tell is then wrong. The uniforms are loose
`Vector4`s, since the ground's own material has no uniform buffer left on WebGPU. The colours are the scene's three voices (`voicesOf`).

At Motion Calm everything is at 55 %, at Still nothing is on top. `?vg-debug=arc:off` leaves it out, `arc:on` is the page as it is, `arc:all` and `arc:<thing>`
stand there from the start, `-<n>` in its form `n`: `arc:rows-1`; `arc:moons-<body>` the stones of that body. `node/voidgarden-arc.mjs` holds the rules, `node/voidgarden-stones.mjs` those of the guest, `node/voidgarden-ball.mjs` what the ball's mirrors do, `node/voidgarden-crystals-wild.mjs` those of the crystals, `node/voidgarden-parts.mjs` those of a song heard before.
