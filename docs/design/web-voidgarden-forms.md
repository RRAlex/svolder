# Void Garden: the forms of a drawn place

Which builds a drawn place has and what in the music brings each. How a place is picked, plays and takes guests is in
[web-voidgarden-turns.md](web-voidgarden-turns.md), the measures of the song's character are there too.

## What a form is

A place may name several builds of one idea (`forms`, `proto/forms.js`), each with the measures it is for. A visit has two: the one that
fits the music best when the place is made ahead, and the one that would fit were the music turned to its opposite; the seed parts what fits
alike. `U.form` (`s.form`) goes from 0 to 1 once in a visit: begun by a change of section when the place has stood for eight bars, over four
bars, and whole on a bar's one. Where the place's last visit in the song began in that first form and another fits within 15 per cent of it, the other begins
(`score.before`, `score.been`); a song's first visit is the music's alone, so the same song begins the same way again. A visit that has stood for twelve bars without one goes over at the next phrase the music is sure of. The first eight beats of a drop are its act's: a change due there begins after them, one on its way stands still. `U.far` (`s.far`, 0.4 to 1) says how big the change of the music is that took it over: what can go part of the way goes so far.
`?vg-debug=world:library,form:hall-flooded@0.5` holds two forms and the way between them, `mood:bass@0.9` a measure.

**The library's four** (`proto/library-forms.js`): the `hall` (full and loud), the `tower`, a round well the flight winds up through (fast,
bright), `flooded` (deep, slow, long bass notes) and `ruin`, open to the sky (sparse, quiet, minor). Hall, water and ruin are one set of
shapes: how much of a wall stands, how open the vault is and how high the water stands are numbers in the shaders, so the one becomes the
other without a new program. The tower is a second set of geometry on the same materials (its `part` numbers begin at 10), and a round door
(`part` 20 on) joins the two. `N.front` is where the second form has got to: it begins 330 units ahead and is by the flight as `s.form` is 1.
The song sets the sizes when the place is made (`sizesOf`: how wide by the bass, how many shelves by the highs, the columns by the drums) and
goes on moving some of it: the water stands as high as the bass has been, the roof is as open as the song is loud, the day is as light as
the song is bright. What is made is what the visit's two need: a ruin adds the sky, the trees and the ivy, the water one sheet that works out
what it mirrors. The tower leaves the camera less room than the hall, so the library hands on a room of its own (`made.room`).

| The arches | For music that is | The clouds | For music that is |
|---|---|---|---|
| `nave`, whole, with arcades on both sides | loud and full | `peaks`, rocks that stand out of the sea | bright, thin in the bass |
| `ruin`, single leaning arches, the sky open | bare, quiet, minor | `towers`, walls of thunder cloud | heavy and loud |
| `arena`, round theatres with a stone wheel | fast, busy drums | `torn`, open over the land | quiet, bare, major |
| `sunk`, half under water | deep and slow | `whirl`, arms that wind round one mountain | fast, busy drums |

Every size in them is drawn from one measure (`TABLE` in `proto/arches-plan.js` and `proto/clouds-plan.js`). Between a nave and a ruin a small change takes
two arches in five and a big one all (`cellForm`); the water rises less far, a theatre stands lower, peaks, towers, tears and the mountain are smaller.

**The stone organ** (`proto/pipes.js`, its numbers in `proto/pipes-forms.js`, what it plays in `proto/pipes-play.js`) and **the record**
(`proto/grooves.js`, `proto/grooves-forms.js`, `proto/grooves-play.js`) have four builds each. A second build is up to four tenths smaller than a
first one, the less the music has changed.

| Build | What it is | What brings it |
|---|---|---|
| `cliffs` | ranks of columns that climb to cliffs on both sides | loud, dense |
| `theatre` | round valleys, their steps wound into a spiral from a pool to the rim, an organ in the middle | chords, a high tempo |
| `floating` | organs torn loose over a wet causeway, lit from the side and out of their joints | few drum hits, bright |
| `cave` | a nave of columns, more of them hanging from its roof, rifts where the day falls in | long bass, dull |
| `hills` | every band of the sound a range of hills, the arm and its needle ahead | loud |
| `canyon` | down in one groove, a diamond on its rod ahead | heavy and long bass |
| `wax` | the inside of a wax cylinder, wound like a spring | soft, few drum hits |
| `broken` | the disc in pieces, heaped like ice | many drum hits, a high tempo |

| The stone organ | From | To | By |
|---|---|---|---|
| `thick`, a column's width | 0.86 | 1.42 | bass |
| `tall`, how high it is built | 0.8 | 1.3 | loud |
| `apart`, from one valley or floating organ to the next | 1.22 | 0.84 | dense |
| `broken`, how jagged the tops are | 0.6 | 1.5 | bright (from about 0.6 on the stone has frost for moss) |
| `wet`, water on the stone | 0.35 | 0.85 | hum |
| `open`, the cave's rifts | 1.3 | 0.72 | minor |

| The record | From | To | By |
|---|---|---|---|
| `high`, the ridges | 0.75 | 1.3 | loud |
| `deep`, the canyon | 0.82 | 1.3 | bass |
| `wide`, the canyon's floor | 1.3 | 0.85 | tempo |
| `rough`, how sharp the lines are | 0.6 | 1.5 | bright (it also picks black, see-through or marbled vinyl) |
| `shards`, how many pieces | 0.2 | 1 | dense |
| `dry`, the water's level at the wax | 1 | -0.7 | hum |

**The great lute** (`proto/kind-instrument.js`, its forms' measures and sizes in `proto/lute-forms.js`) and **the clock tower**
(`proto/kind-machine.js`, `proto/tower-forms.js`) have three and four forms, every one in a file of its own. `proto/meeting.js` puts a visit's two together:
each has bodies, a sky, an air and lamps of its own; the second comes from 300 units ahead to the flight, and one front parts them. Before a change only the first is
drawn, after it only the second. A form with walls all round ends in a frame at the front (`mouth`), made of what the place is made of. The programs of both are
made with the twin ahead of the visit; the second's shapes go to the card from the fifth second on, one thing every 0.2 s, before the first moment of a change.

| Form | What it is | What brings it |
|---|---|---|
| `lute` | inside the lute's bowl, hammers overhead (`proto/kind-instrument.js`) | full and loud |
| `viol` | the rooms inside a row of cellos, light through the f-holes, sand that draws the note (`proto/lute-viol.js`) | long low notes, a clear tune over them, slow |
| `wires` | cables from bridge to bridge over a sea of cloud, a town far under it; the way goes through a round gate in each (`proto/lute-wires.js`) | bare and quiet, a clear tune |
| `hall` | the works behind the clock faces (`proto/tower-hall.js`) | full and loud |
| `orrery` | a model of the planets under a chart of the night (`proto/tower-orrery.js`) | long low notes, slow |
| `bells` | the bell chamber, morning through tall slatted openings (`proto/tower-bells.js`) | a melody, bright |
| `apart` | inside a watch's open case, its pieces apart along the way (`proto/tower-apart.js`) | bare and quiet |

| The great lute | From | To | By |
|---|---|---|---|
| `violWide`, the rooms | 0.94 | 1.12 | bass |
| `violArch`, how high the belly is arched | 2.4 | 5.2 | loud |
| `wiresApart`, from bridge to bridge, in rows of hammers | 4 | 3 | dense |
| `wiresThick` | 0.26 | 0.42 | bass |

| The clock tower | From | To | By |
|---|---|---|---|
| `planets` | 0.9 | 1.25 | bass |
| `suns` | 2.4 | 3.6 | loud |
| `bells` | 0.94 | 1.2 | bass |
| `swing`, how far they swing out | 0.45 | 0.95 | loud |
| `parts`, the watch's wheels | 0.85 | 1.1 | loud |

All of them play the place's act: what a stroke is to the lute (a string, a thread of light between two staves) is a line of sand and the
purfling of a cello, a cable and the rim of a bridge. In the tower the bells, the coloured window, the ring of rings and a break's pendulums are the same in every form
(`proto/tower-acts.js`); up the stair go the hall's wheels, the planets, the watch's wheels, and the chamber's own bells go right round.

| Part | The stone organ | The record |
|---|---|---|
| Groove | a kick pushes the columns up on one side, the next one on the other, a snare across from it | the ridges are the sound, a kick runs back along them as light from the needle |
| Build | ranks rise round the flight, one a beat, the light in the joints with them | it turns faster, its ridges smooth out; the cylinder closes, the pieces draw together |
| Breath | stands | the needle is lifted: flat and whole |
| Drop | one ring from under the flight; then in the seed's order steps, a gate, walls, a fan of ranks that sing (the theatre's ranks are its own steps, round the pool) | the ridges stand up from the needle, twice as high; then other cuts, a scratch before each (none in Calm) |
| Break | low wet stones, the strongest note raises the columns round one place | slower, one long low hill a note |

The fog over the columns and the disc is worked out at their corners. What only one build has draws no corner while that build is out of the
picture; its number of instances stays, since the renderer would make another program for another one.

**The cave of light** (`proto/kind-cave.js`, its numbers in `proto/cave-forms.js`) and **the stair falls** (`proto/stairs.js`,
`proto/stairs-forms.js`, `proto/stairs-bodies.js`) have four forms each. The second form comes as a front from 330 units ahead and is past the
flight as `s.form` is 1: what lies ahead of it stands there already, and the flight goes in.

| Form | What it is | What brings it |
|---|---|---|
| `river` | flowstone over a slow river of light | loud, long bass |
| `ice` | a tunnel melted through a glacier, hollow after hollow, the day behind it, the river under a frozen skin | bright, not many drum hits |
| `hall` | round halls with a hole to the sky, a shaft of day on a green island in a lake | few drum hits, clear chords |
| `crystals` | giant crystals from wall to wall, the flight between them, the river run dry | many drum hits, a high tempo |
| `steps` | giant steps of dark wet stone, water over every edge | loud, many drum hits |
| `well` | a round shaft, basins wound round its wall like a stair | long bass, few drum hits |
| `terraces` | wide still pools behind thin rims, lit from under, the sky and the far rims in them | soft, rather slow |
| `broken` | the stairs in pieces over a deep sea, water falling off the end of each | bright, many drum hits |

| The cave | From | To | By |
|---|---|---|---|
| `wide` | 0.88 | 1.2 | bass |
| `high` | 0.86 | 1.22 | bright |
| `thick`, the giant crystals | 0.78 | 1.4 | bass |
| `many`, how much stone and ice hangs | 0.55 | 1 | dense |
| `hole`, the opening of a hall | 15 | 23 | loud |
| `thin`, how much day the ice lets in | 0.62 | 1.12 | loud |
| `green`, what grows in a hall | 0.45 | 1 | tune |

| The stair falls | From | To | By |
|---|---|---|---|
| `mouth`, the well's inner radius | 20 | 24 | bass |
| `turn`, basins to one turn | 11 | 15 | tempo |
| `pitch`, how far a turn goes down | 46 | 58 | loud |
| `low`, a terrace's height | 2.6 | 4 | bass |
| `wind`, how much the rims wind | 2.4 | 3.6 | tune |
| `pieces`, how many there are of the most | 0.45 | 1 | dense |
| `spread`, how high they hang | 0.75 | 1.3 | bright |
| `heavy`, how large they are | 0.85 | 1.35 | bass |

Both play their act in every form, from the same numbers (`proto/cave-play.js`, `proto/stairs-play.js`). In the ice the lamps stand behind the
wall, the rings run through its cracks, and frozen-in bubbles have the glow worms' part; among the crystals the giants of one side answer the
snare and the small ones round their feet are the worms. A basin of the well or of a broken flight takes its stroke a little after the one over
it (`RUN`), so the light goes down the stair; the terraces light up pool by pool.

The falling steps are drawn as they are without the other forms: what the others need stands in their shader only when the visit has one.
Under a dark sky the still pools and the pieces of the broken stairs hold more light of their own, and a pool is less of a mirror (`gloom` in
`proto/stairs.js`).

**The whirlpool** (`proto/whirl.js`, its numbers in `proto/whirl-forms.js`, what stands in its water in `proto/whirl-bodies.js`) and **the frozen waves**
(`proto/waves.js`, `proto/waves-forms.js`, `proto/waves-bodies.js`) have four builds each. All of them play the acts above with the same water; the tables
there tell the first build of each.

| Build | What it is | What brings it |
|---|---|---|
| `funnel` | one great throat, stone ribs in its wall | heavy bass, loud |
| `spout` | the water climbs out of the middle as a column to a cloud that winds the other way; two more far off | bright, fast |
| `ring` | rings of rocks and arches in the turning water, the way leads through a gate in each | many drum hits, loud |
| `pair` | two whirls that turn against each other, the way along the ridge between them, where the waters meet a wall of spray | clear chords, quiet |
| `hang` | two seas of breaking waves that stand still on both sides | loud, many drum hits |
| `tunnel` | inside a wave that has closed over the way, torn open here and there | heavy bass that goes on between the beats |
| `swell` | the open sea in long swells, the sun low over it | quiet, slow |
| `ice` | the sea frozen over, plates pushed up on both sides, light under clear ice | bright, many drum hits |

| The whirlpool | From | To | By |
|---|---|---|---|
| `deep`, the throat | 0.8 | 1.22 | bass |
| `thick`, the column | 0.72 | 1.4 | bass |
| `bend`, how far it leans and winds | 0.35 | 1.3 | tune |
| `tall`, the rocks | 0.82 | 1.25 | loud |
| `many`, how many rocks | 0.45 | 0.95 | dense |
| `rough`, how jagged they are | 0.7 | 1.4 | bright |
| `second`, the other whirl | 0.72 | 1.18 | hum |
| `apart`, how far the two lie apart | 0.92 | 1.12 | bright |
| `wall`, the spray between them | 0.78 | 1.28 | loud |

| The frozen waves | From | To | By |
|---|---|---|---|
| `round`, the tunnel's radius | 13.5 | 18.5 | bass |
| `torn`, its windows | 0.25 | 0.8 | dense |
| `wind`, how its ribs wind | 0.3 | 1.5 | tune |
| `long`, from swell to swell | 128 | 74 | tempo |
| `heave`, how high they are | 0.72 | 1.3 | bass |
| `caps`, white water on them | 0.1 | 0.8 | loud |
| `many`, the plates | 0.5 | 1 | dense |
| `tall`, how high they stand | 0.8 | 1.3 | loud |
| `clear`, clear ice for frosted | 0.25 | 0.9 | bright |

Where the way through the water ends, in the tunnel and in the tube of a drop, stands the eye of the wave (`eyeOf` in `proto/waves-bodies.js`, its place
`eyeAt` in `proto/waves-forms.js`) and no bare sky: a whirl that the water runs down with a light at the bottom; each kick sends a ring of light down it and a snare
lights its arms of foam. As the next form takes the tunnel's place the eye comes nearer in front of it, from 282 units to 120, so what is left of the tunnel always ends in it;
when a drop or a rest opens the walls it is gone at once. Down the tunnel the haze is held back and the far bend is dark water: the light at the eye's bottom comes round it, and the last three kicks
run away into it, a ring of light each.

A wave nobody is inside of has an open lip (`LIP` in `proto/waves-forms.js`): thrown out and stopped in the air over the hollow of its wave, 2.2 radians round at the most, and smaller the lower the
wave is. Round to its own foot it would be a roll, and from the trough beside it a fat body that creeps along. Only the wave the flight is in closes (`TUBE`, the acts' `lean`). A crest
has horns and dips (`HORN`), which `height` knows.

Of two whirls one has the light in its throat and the other lies dark with foam: in a major key the near one is lit, in a minor key the far one. The
waves go over from afar toward the flight (`sharesAt`), the whirlpool all at once, for it is one thing round one middle. Rocks rise out of the water as
they come and sink as they go; a gate the flight is about to pass does neither (`gatesAt`). `solid` tells the flight's harness where stone or ice
stands, `blocked` the shots where it will stand a little later, and that a shot that moves in on the middle would come under the water there. A wave
that closes to a tunnel moves its foot across the flight's way: until the roof is there the shots keep to a narrower lane, and `height` tells the
flight of the water in that lane alone (`laneOf`), or it would keep over the crest and come down through the roof. A tunnel that goes over into the
open sea or the ice sinks as it goes, and its wall leans in: there the lane is narrower still. Between the tunnel and the ice
the plates have half of the change for themselves, the one in which less of the tunnel stands (`platesTurn`): both at once would be the dearest picture
of the place. The haze of both places is worked out at the corners (`hazeOf` in `proto/finish.js`, also for the organ, the record and the stairs'
bodies), and no surface asks for derivatives. The harness is
`node/voidgarden-forms7.mjs`.

## What else the music decides

The seed only shifts these a little, and parts what the music leaves alike:

| What | Where | By |
|---|---|---|
| the hour (night, evening, morning, of those a form has) | viol, wires, bells and apart | bright, against the songs before |
| who gets which of the scene's colours (the warmer one high in a major key) | the same and the orrery (`proto/roles.js`) | minor |
| which metal is the gold: red, yellow or pale | the clock taken apart | minor |
| warm or cold stone | the stairs | minor |
| milky or clear water | the stairs | dense |
| rust | the stone organ | dense |
| foam | the frozen waves and their sea | dense |

The hour is measured against the songs the page has shown before, not against a fixed middle (`usual` in `proto/mood.js`, a slow running mean and
spread of `bright` over the visits, `HOUR` its start): a song brighter than those gets a brighter hour, and among any kind of music each hour comes
about as often as the form lists it. So the same song need not have the same hour twice.

The roles go over to a new deal within about a second (`createRoles`): a turn of the colours can change which of them is high.

## What meets a drawn place

Things of the rest of the show come into a drawn place and do something there that they do nowhere else (`proto/mix.js` says which and where).
A land holds them (`proto/mix-stand.js`, `proto/grooves-fire.js`), and `proto/meets.js` says when each comes and goes:

| Place | What comes | What in the music calls it |
|---|---|---|
| arches | strings of light, one band each | a clear tune, few drums, the high voice |
| arches | searchlights on the arch the snare lit | loud, many drums, the low voice |
| stone pipes | an organ of light | a clear tune in minor, the high voice |
| stone pipes | towers on the stones | much bass, loud, the low voice |
| stairs, broken | shafts of light in the falls | a bright sound, many drums |
| record, hills | a row of towers at the needle on each beat | loud, much bass, a groove |
| record | fire on the ridge that sings, coals where the tune was | loud with a clear tune, the middle voice |
| record, clouds, whirlpool, library, works, instrument | black and white | minor, dark, loud |

The land plays alone for two bars. What is called then comes over two bars, or within a beat of a drop, stays 8 to 16 bars, goes over two and leaves room for
another; one is on show at a time, the weather draws back for it, and one that was just here is called less. The measures are held against
the songs before and the voices against the song's own usual balance, so a song keeps its own and another gets others. Black and white is a guest like the weather: it is picked for the visit.

For looking, `?vg-debug=mix:off` keeps all of it out, `mix:city+beacons` lets those alone in and keeps them there for the whole visit, and `mix:on` is as
if nothing were asked (`proto/mix.js`).

## Snow and ice

The winter garden, the ice in the cave and the ice on the sea are not white. Their colours come from `proto/shades.js`, worked out on the processor:

- **Snow** (`createSnow`) has five steps from its shade to its light. The light's hue is the sun's, turned to where snow is still snow: a gold gives a
  rose, a green a mint, what lies between the two a violet or a blue. The shade is a cold hue of the scene's colours, the one furthest from the light and
  at least 75 degrees from it, never a red, a brown or a yellow. The way from one to the other goes round the wheel past the cold side, so the snow in
  between has colours of its own.
- **The sea's ice** (`createIce`) lets two hues through, both from the scene's colours and at least 80 degrees apart. The plates keep the colours of
  the scene; where the first of these is pale, the accent takes its place (`createDyed`).
- **The cave** (`caveTones`, `createCaveIce`) has three colours in every picture. Two are ices, at least 64 degrees apart, chosen from all the scene's
  colours: a green gives emerald or jade, a cold hue itself, a magenta seldom counts, a warm one never. If the scene has no second one, the first
  chooses its partner. They stand in the walls in large patches, and the river's ice is always the other one. The third is the lamps' behind the wall,
  coral to gold, the scene's own warm colour if it has one. Where a lamp is strong the ice steps back, or the two together would be grey. The snow is
  cold, cyan to blue, with the ice's glow in its hollows. The hues are worked out in the place's step, before the lamps are set.
- **How bright it gets** (`held`): the picture's tone curve bleaches a strong light, a blue and a pink before a yellow. So snow and ice gain less the
  brighter they are, and no channel goes over a top.
- A turn of the colours can bring another of them to the front at once: snow, the sea's ice and the cave go over within about a second.
- Only the glitter, the beads of ice and the light itself are white.

In the winter garden a frozen brook winds along the way (its course `BROOK`, two swings and no noise, for every blade asks for its ground; `snowBed` in `proto/garden.js`, the same numbers in `proto/garden-plan.js`): dark, with cracks,
the nearest stems upside down in it. Its width is the proportion `ice`, 0.7 to 1.45, brought by the bass. The stems, the grass and the webs take the
snow's colours too.
