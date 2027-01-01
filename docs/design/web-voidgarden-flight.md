<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the camera, the river and the land

The parts of [web-voidgarden.md](web-voidgarden.md) that make the flight change with each song: the
camera's shots, the river's own light and the land's types and drift.

**The camera's shots** (`motion.js`). Each section takes a shot from the seed and the music: a low
**skim**, a high **aerial** (60 units at the most), an **orbit** round the hero (under `fly:fast` and
`fly:faster` it looks down as far as it takes to keep the hero in the picture), a **dolly** in, a
**roll**, a side **track**, a **crane** (from near the ground up, the lens narrowing), a **spiral** (a
climbing turn round the hero that widens as it rises), a **handheld** (a small fast tremor of the view), a
low **chase** beside the flight line, a **dutch** (a held tilt of the horizon), a **race** (low and fast along
the line, the speed ramping up over the shot, fully on a drop, the lens opening with it) and a **slalom** (a
weave to either side along the line, leaning to the lower ground ahead, the camera banking into each turn).
A build or a drop favours the race (`rush`); `shot:race` and `shot:slalom` keep either on. A song has its own character from its seed (`songOf`: height, pace, field of
view, orbit span, how often a drop is cut), so altitude runs about 1 to 60. A shot ends on a section change or
when the music (loudness and flux, per bar, whatever the tempo) has given it a seeded amount (3.4 to 5.6 bars at an ordinary loudness,
`SHOT_BARS`), and then waits for a phrase boundary while beats are counted: a `section` event, or the downbeat of every fourth bar
counted from the last section as the scene clock counts them (`vj/scenes.js`: the same bars, the same `barOf` grid of the director's
beat phase, the scene's own 8-bar boundaries among them; the scene wire hands the rig the conductor's `scenes`). A world that lands (a
journey) starts a shot of its own, with no cut. A world of 12 to 24 bars takes 3 or 4 shots, now and then 2 (`node/voidgarden-camera-moves.mjs` counts
60 worlds at 128 and at 174 bpm); with no beat counted it changes at once, as the music asks. On Full only a hard
cut lands (whip-pan, snap to top-down, field-of-view punch, barrel roll, zoom-through, reverse: the view snaps round to
look back at the hero from beyond it for a bar, and a whip takes it home on the downbeat, or at once where the land
takes its place or a tunnel arrives; with no place the cut is a whip): a big hit (a `peak` event) or a drop's start
arms a
seeded cut (the song's `cutRate`) for `CUT_ARM_S` and it lands on the next downbeat (a `beat` event while the director's beat phase is on a bar line, `barOf`), so
never without a beat; a shot change on a phrase boundary counts as one too: its lens and height land in a moment, while the camera's
place beside the line, its turn and its tilt go over softly (`toward`: about a second and a half for ten units; the flight's speed goes by the shot's turn, not by the way over). At
most one hard cut lands per 4 bars (`CUT_BEATS` beats from the last, on the beat events' own numbers); the beatless
and the stopped music cut nothing, and an armed cut whose downbeat never comes lapses. The shot's turn, shift and push join the drag's swing: the drag and
a cut shrink at once where the clearance would be lost, the shot's share at a finite rate, the view stays
under 85 degrees down, and the pivot is the hero's distance. Calm shows half a shot, Still none.
`u.shock` is the camera's shake. `node/voidgarden-camera.mjs` and `node/voidgarden-camera-moves.mjs` prove it.

**The speed by the music** (`flight-gait.js`, `flight-drive.js`, `driveStep` in `motion.js`). The flight has three gaits. It **glides** (6 units
a second and a little more) while no beat plays: an intro, a break, calm music. It **cruises** at about half its top speed while one does: three
hits at ordinary loudness make a beat, and it holds for a bar without one. And it **rushes** at the top speed for a counted number of bars, from
a downbeat to a downbeat. `createGait` holds the rules, all in bars of the director's grid (`barOf`):

| A rush opens | Its length (`rush:middle`, the one in force) |
|---|---|
| on the first downbeat of a drop, pending or there | 16 bars; it lets go at bar 8 or 12 when the music has cooled |
| when a strong part comes back after 5 s or more without a beat | as a drop; 8 bars when the page opens in the middle of a loud song |
| in the last bars of a build (the VJ's tension from 0.7) | a ramp over 4 bars up to 92 % of the top; the drop makes it the rush itself, 16 bars in all |
| in a hot groove (heat 0.72, and near the hottest of late), once rested, on a 4-bar phrase | 8 bars as a rule, now and then 12 or 4 |
| after 24 bars of beat without one, whatever the heat | 8 or 12 |

No rush is longer than 32 seconds (whole phrases, so 8 bars at 85 bpm). A break or a silence ends one at once; nothing else does in the middle of
a bar. After one the flight falls back over a bar or two, a breath under the cruise, and cruises for twice its bars and 4 more (8 at the least, 24
at the most); a drop, a return or a build cuts that to 8. So a song with a beat rushes for a quarter to a third of its time. Each rush is flown
its own way, never the last one's again and the least seen first (`HOWS`: low along the river, a race with the lens opening, a weave, beside the
line, up over a crest and down, aside, from under), in one shot, with a second one from the phrase boundary after 8 bars and no cut that turns the view away. A world keeps one of its
four shots for its first rush until its 16th bar. No lens is swapped in and no covering lens is offered while a rush runs. A build whose kicks drop out
still ramps, and the drop has 2 s to bring the beat back. `rush:<middle|short|long|off>`
compares: `short` rushes for 4 to 8 bars and rests 8 to 12, `long` for 8 to 16 and rests 24 to 28, `off` has no gaits: the heat alone gives the
speed. The wire writes `V.gait` and `V.rushLeft` (the bars still to go) for the VJ and the overlays, and no rush opens while `V.rushHold` is true.
The readout shows the gait, the speed flown and asked for, and what holds it (the scene, a bend, the frame rate, a turned shot, the land's
budget, a journey).

The heat (0 to 1) says how hot the music is: the channels' level, the last kicks' hardness, the hits a second, the bass, the flux and the tempo
(from 70 bpm; hard kicks at a slow tempo count twice the beats), gated by the level so quiet music has none. It rises within two beats and falls
over seconds; no word of the song's parts is in it. In a cruise it moves the speed between 42 and 49 % of the top (of 70 % of the ground's top at the
least, so the sea's cruise is no walk; never over 62 % of what the land's budget allows), and a shot or a peak bends that by a few percent; a kick shoves the camera on by up to 7 %. `PACES` holds the settings: `fast` (84 units a second at the top over the ground, the
one in force: `PACE`), `faster` (116) and `now`, the plain factor below, which has no gaits. `fly:<now|fast|faster>` picks one; a still, Motion
Still fly the plain factor, Calm halves. `TOPS` gives each kind of world its share of the top: about three quarters in the sky and in space,
a little over half under water (the lens, the lean and the sink show as much at a lower top); where no land is drawn (`LANDLESS`) the land's budget holds nothing. The speed also holds under the
rate the view may turn with the bends ahead (`yaw`), a fifth lower while the view is turned to the side or back, and at 45 units a second while a
journey runs (the journey's camera may move 1.3 times the flight's own speed, never under 48 a second, so its lift and fall fit in; past the switch
its view turns at most 55 degrees a second until it has caught up).

The speed is the same at 60, 30 and 20 frames a second. What a flight needs of the land is tiles a second, so a longer frame of the cache may draw
more tiles (`fillMost(rings, dt)`: 32 in a 60th of a second, 72 in a 30th, 112 in a 20th; 20, 48 and 76 on the budget's weak land steps, where the top is 74 %), its
windows move with the seconds, and the most the camera may move in a frame (`moveLimit(rings, dt)`) grows with it.

At speed the look-ahead over the ground reaches 1.25 s of flight, the climb is a damped spring, the camera leans into the bend, sinks toward the
ground and opens the lens (`bank`, `sink`, `fov`), and a peak streaks the picture for its surge under the live VJ. No tree stands on the line
(`treesAround`'s `lane`: a river that splits round an island puts the line over the island), and a shot that rides beside it keeps its height and
climbs over a forest there. What is placed ahead of the camera (the marks, the river's pulses, the kick's band on the land, the
objects) goes further out by `leadOf(v)`, so it is seen as long, and a fast flight is given up to three times the objects a bar, so it meets as
many on the way. `node/voidgarden-flight-speed.mjs` prints the speeds and the rushes over the fixture songs and flies the land cache under the
flight itself.

**The figures** (`flight-acro.js`, `acroStep` in `motion.js`). In a rush the flight turns over now and then. A figure starts on a downbeat, lasts
a counted number of bars and ends level on a downbeat:

| Figure | What the camera does | Bars |
|---|---|---|
| `upsidedown` | half a turn in 1 or 2 beats (`halfTurnBeats`), on along the line on its back, and on round to upright | 4 or 8 |
| `corkscrew` | one even turn over the whole figure | 4 or 8 |
| `quarters` | a quarter turn on each downbeat, still in between | 4 |
| `over` | up 26 units looking up, over the top on its back, down looking down, level | 4 |
| `helix` | a circle 16 units wide round the line, its back to the outside | 4 or 8 |
| `knife` | one bend flown at 80 degrees, leaning into it | 1 |

Each peak of a song has one (a drop or a beat that comes back, after 24 bars of beat; in a song with no drop for 48 bars its fourth rush), of the other
rushes one in three at the most, and 16 bars lie between two. A song's first big one is `upsidedown`; before it only the small ones come (`corkscrew`,
`quarters`, `knife`). Calm music, Calm and Still have none, and Calm tilts the horizon by 15 degrees at the most. The scene says what it has
room for (`offersOf`, what suits it first): no `over` and no `helix` in a tube, a drawn place or a low forest, no `corkscrew` among trees, and no
`upsidedown` in the mirror world, whose picture is the same on its back, or in space and a tube, which have no up. The VJ's memory picks the least seen of them. What takes the picture for itself (a journey, a
moment, melting ground, the cover's landscape, a fold) holds a planned figure back for up to 4 bars; a peak asks again while its rush lasts.

A figure's own look down (`over`, `helix`) fades out from 0.45 to 0.72 radians below level (`FIGURE_DOWN`): when the flight already looks into a deep
valley, the corners of the turned picture still show drawn land.

A figure turns the picture about the middle of the view, so the eye keeps the point it flies to, and its heading is the line's: the land's window
needs no more than before (the corners see the ground 15 units behind the camera at the most, the drawn lands reach 16). While one runs the rest of the camera is
quiet (`still`): no other tilt, no kick on the lens or the speed, no hard cut, no vertigo, no handheld, no weave; the VJ swaps no lens, holds its
titles and changes no world (`V.turn`). A break, a silence or a journey brings the view home at once in 1 to 2 seconds, on round past a quarter turn, else
back. The picture's own up is `u.turned` (`tsl/upright.js`): what is drawn over the whole picture (haze, sun rays, rain on the lens, the
mirror's slices, black light) reads it, so rain falls to the ground and the rays come from the sun whichever way up the view is; the hero stands
by the level view's right and up. `turn:<figure>` shows one again and again, `turn:more` more of them, `turn:off` none and `turn:<degrees>` holds the
view turned for a still; the readout names the figure and its bars left. `node/voidgarden-acrobatics.mjs` proves it.

**The slow roll** (`flight-roll.js`, `slowStep` in `motion.js`). Where one flies through something the view turns once round its own middle, evenly and
over many bars. The places are those that hand the rig a tube (the tunnels, the sponge corridor, the cave, the library with its tower, the lute, the
music box, the open sea) and the inside of a wave, which says through `hollow` how far it is closed round the flight. It needs no rush, and the music says
what it does:

| What | From what in the music | Value |
|---|---|---|
| when | a line of the phrase (every 4 bars), 2 bars into the place at the soonest | 8 bars upright between two in soft music, 4 in loud |
| how long | the heat: the fewest of 8, 12 and 16 bars that take the seconds asked for | 22 s in soft music, 13 s in loud |
| which way | the last four bars against the four before: brighter to the right, darker to the left, the same the other way than last | 5 % |
| a stop on its back | those bars are softer (under 0.8 of the ones before), or it would be the third whole turn in a row | 4 bars there, 4 bars for each half |
| a break in the first half of a turn | the break itself, or a bar under half the song's usual loudness | on its back until the beat is back, 16 bars at the most |

It starts and ends upright on a bar line. The end of the place, a silence, a journey, a lower Motion level and a figure bring it home in 1 to 4 seconds, on
round past 150 degrees, else back; a figure that is planned waits for that, so the two are never seen together. Beside it the other tilts keep 15 % (`still`)
and the barrel cut stays away. Lights, lenses, words and a change of scene go on, for it leads nothing; only its beginning waits while a light has the drop
or an endless zoom runs. The zoom turns by itself and goes on the way the view was rolling (`V.rolling`). Calm and Still have none. `roll:on` turns again and
again, `roll:back` with the stop, `roll:off` never; the readout names it with its bars left. `node/voidgarden-roll.mjs` proves it and prints how often it comes.

A rush also leans up to 1.6 times as far into its bends (`RUSH_LEAN`), and two of its ways turn the view: `aside` hangs it 34 degrees out to one side
of the line and then to the other (inside what a turned view may do at full speed), `under` flies low and looks up at what stands there. One rush in three
ends in a look back over what it flew through (the `reverse` cut).

**The plain factor** (`motion.js`, `fly:now`). The flight's speed factor (times `5 + 11 * loudness` units a second) has a floor of 0.8
(an orbit or a crane still drifts forward; a break's own is 0.9), a drop's base of 2 (`DROP_BASE`; a peak on a drop
surges it by up to 30 % over 1.4 s) and a ceiling of 3.8 (`SPEED_MAX`; `SPEED_WEAK` 2.6 on the land budget's weakest
step, `speedCap(rings)`). The tempo adds to it: from 100 bpm a loud passage flies up to 35 % faster by 130 bpm and
up to 40 % more by 170 (`tempoGain(bpm, energy)`, the energy the loudness above 0.2), read from the `beat` events'
own `bpm`; it is lost 3 s after the last beat, with a silence or a pause, so the music stopping unwinds it. A build
dollies: while it lasts (the VJ's tension, or 4 bars of a seeded build) the flight speeds up by up to 25 % while the
lens narrows by up to 16 %, and the drop lets both go at once. The climb over rising ground quickens above a factor
of 2.2, so the faster flight keeps the clearance. Calm halves the speed as before. The ceiling also follows the frame rate: the camera moves no more in a frame than the land cache draws for (`moveLimit(rings)` in `layers/land-cache.js`, the move at which a frame draws its most tiles; 2.1 units a frame on the full steps, 1.4 on the weak ones, rings under `WEAK_RINGS`), so a slow frame rate lowers the speed and never shows a hole. A break holds a shot's own speed to 0.9 and an intro
to 1.3 (`CALM_SHOT_V`), so the calm passages glide whatever the seeded shot; the floor holds after a live race's cruise. A punch, a
dolly and a hard cut live only while the music is heard (beats counted, not muted, not paused, not silent): the armed cut, the landing
a mid-bar section owes the next downbeat and the punch lapse on the page's clock, and the build's dolly eases on the music's. They
read the Motion level the lights read (`levelOf`, and the V's level, 0 at Still): Still has none of the three.

**The composition** (`motion.js`). On a calm part (an intro or a break) the view tilts up by 3.5 degrees (the
horizon sits about a fifth of the frame under the top, from about a ninth, at a break's height and lens) and turns 4 degrees off the hero (a seeded side per shot), eased and by the Motion
level's share; a tube keeps its look down the axis. `?vg-debug=part:intro|build|drop|break` holds the camera in a
song part (a still of the drop's wide lens or the build's dolly zoom).

**The lens** (`motion.js`). The field of view follows the song's part (the VJ's, else the section): a drop opens
to a wide band, 85 to 95 degrees (the shot's own number in it, from a stream of its own so the shots keep
theirs; it releases at about 0.55 s a time constant, faster than it narrows), a break closes to a telephoto of 33 to
38, both eased (about 2 s) and by the Motion level's share (Calm half, Still none). On a kick event the lens
punches open by 1.5 to 5 degrees (the kick's amp) and settles in a quarter of a second (`PUNCH_DEG`; Calm half,
Still none); no kick, no punch. On a strong beat (every fourth, and a peak) the lens breathes 2 to 4 degrees, at Full
only. Now and then (3 shots in 10, at a seeded point of the shot's music) a **vertigo** runs for about a bar of
the tempo: the camera dollies in (or out) by 30 to 42 % of its distance to the hero while the lens opens
(closes) by the same ratio, so the sphere keeps its size and the background stretches; it eases back over
the next bar and a half. The dolly rides the swing, so a clearance that cuts it short cuts the lens' move
with it. The rig keeps the lens in 32 to 98 degrees (`LENS_RANGE`) whatever adds to it in the rig (a punch, the shake, a tall
screen); the top is a soft one (from 90 degrees the punch eases into it and shows scaled down on a wide drop lens, not cut off flat); the lens and hole maths read `FOV_MAX` (120, `layers/objects.js`); a journey and the timewarp punch widen the lens
after the rig, so `aimCamera` in `layers.js` clamps the camera's final lens to 120.

**The tunnel camera** (the seam's `tube`, set by `worlds/tunnel.js`). Inside a tube only the shots that look down
it apply (`TUBE_SHOTS`: no aerial, crane, spiral or orbit; the cuts that turn the view, the whip, the
top-down and the reverse, are left out). The camera roams the cross-section: a slow orbit round the axis (a
radius that breathes), a side drift and a swoop toward the walls and the ceiling on a peak (out and home in
three seconds, `SWOOP_S`, and none begins while one is on), up to 44 % of
the half width and 50 % of the half height; the Motion level's share of it. It sits on the axis on average
(the tube's axis follows the flight's height, not the roam: `seam.roamY` is what it leaves out) and looks at a
point down the tube leaning 40 % of the way after the camera's offset, so the view stays within about 30
degrees of the axis. The flight holds a mid height there (the tube follows it; a shot's altitude only matters
on leaving) and the roam's lift fades over a second or two after a tube. The hero floats on the axis' height there.

**The land tube's shape** (`worlds/tunnel-shape.js`, pure; the world steps it from each frame's events and puts it on the seam as
`seam.shape`). The section is the bounding ellipse (`TUBE`, which the roam reads) scaled at each angle by a form: `round` (the
ellipse, today's tube bit for bit), `square` and `hex` (rounded, flats at the floor) and `flower` (six petals), each reaching the
ellipse at its corners or petals and no less than 84 / 87 / 76 % at its flats or notches (`FORM_MIN`). The form shapes the wall only:
the flight's height reference (`tubeFloor`) is the round tube's in every form, so the camera does not climb. The forms morph into one
another: at a phrase boundary (a `section` event, or the `GRID_BARS`th bar start after one, counted off the beats as the lenses
do; before the first section the 8th bar start is taken as the entry) a seeded draw changes the form one time in two, to another form over 1 to 2 bars; with no events
the form holds. `tubeform:<round|square|hex|flower>` holds one. The flight line takes a seeded bend (a third wave of 7 units that
takes half of the first two waves' reach, so the line's drift stays inside the land ring's 72 units), a function of depth
(`shape.bendAt(z)`): a turn at a phrase boundary starts 420 units ahead of the camera, past the fill's window, and eases over 210 units
of depth, so the line the set pieces stand on never moves. Rings of the accent colour run down the tube on each kick (at most 3 alive, 1.2 s each, 240 units a second) and
push the wall inward in a ripple of at most 12 % of the half height, scaled by the bass; streaks (the fill's `streaks` life) rush
at the camera on each beat at the flight's speed times one plus the loudness (at most 24); Calm halves every launch, Still
launches none, and a pause or a mute ends what is on show. One visit in three has windows: at a phrase
boundary a patch of wall (at most 2 at once) opens onto the sky and land outside for 4 to 8 bars; `tubewin:on|off` shows two
always (130 and 250 units ahead) or never. A side bore opens in the wall at a plan cell of 1152 units (seeded, a still shows it; about
one in 37 to 55 s of flight, 2 to 3.5 phrases of 8 bars at 120 bpm); `tubefork:on|off` holds one 70 units ahead or none. The openings
are patches of their own on the wall, not terms of the wall's shader (see `web-voidgarden-fill-worlds.md`). Streak speed and the camera's own pace are
not tied: the camera's speed is `motion.js`'s.

**The sphere's presence** (`layers/hero.js`). Each section draws from the seed whether the sphere is there (half of
them it is away; Calm a quarter), where it stands (centred in about half, else off to a side or up and
down) and how far (further off in 3 sections in 10). It fades out and in over a few seconds and never
pops; a still, a probe, Still shows it whole and centred. In every frame the disc is
kept inside the frame: the body shrinks as it nears an edge and is gone by the time its centre leaves it,
so it is never cut. `ctx.hero.hs` carries the shrink; the layer draws nothing under 2 % of it.
Where it is there, it is at arm's length in every land: the globe fills at least a share of the picture's height that depends on the part
of the song and the loudness (`HERO.seen`: 0.3 in an intro, 0.33 in a break, 0.42 in a build, 0.62 in a drop). It comes nearer along the
flight for that, down to `HERO.near` units, and grows for the rest, `HERO.grow` times at most, still above the ground; it comes within a
second and goes back slowly. An open shell is measured with all its plates: they fill `HERO.open` of the height at the most, whole inside the
frame. A still, a probe and Still keep the plain place and size.

**The river's light** (`layers/river-pulse.js` is the pure part, `layers/river.js` draws it). The water's
own light moves with the music: a pulse on each beat, in the colour of its band (the kick's bass in the
palette's second colour, the snare's mids between the two, the hat's highs cooled toward white), laid out by
one of eight patterns the song picks for each section from its seed and how noisy and dense the music reads:
*chase* (a front runs off down the river), *strobe* (three bars of light flash in place ahead of the flight),
*spread* (one solid ring opens from the river's centre, 40 units ahead of the camera, nearer than the marks' beat lights) and *ripples* (a train of rings, as close together as the flux asks, opens from the
sphere's reflection on the water; the rings run about 110 units out, twice the first look's reach, and fade out along the way rather than stop). Four more: *wave* (one broad slow front a beat, for a quiet water), *converge* (fronts start far ahead and run back toward the camera, for a build), *scatter* (two solid rings a beat at seeded spots ahead, for a noisy drop) and *heartbeat* (one big slow solid ring on the bass beats only). While the light rig's laser cue runs (`ctx.lightRig().cue`), every beat is three thin fast fronts staggered along the river whatever the pattern. A section's entry asks the pick again; nothing is on a bar clock. The
flux sets the ripples' density. The pool is eight pulses; the budget's water steps shed it (four at 0.5
and at a desktop's last, none at a phone's 0), and a Calm level has no strobe, half the strength and a slower front. With no director's events
(a still) the beats are the scene's 120 a minute replayed from the time, so a seed and a time give the same
pulses. The marks layer's beat lights float on this water as points; the pulses are the water's surface
light, so the two do not double. `?vg-debug=river:chase|strobe|spread|ripples|wave|converge|scatter|heartbeat` keeps one pattern on; the readout always names the pattern in force (`river <pattern>`).

**Land types and the drift** (`layers/land.js`, `land-morph.js`). Each world has a land type from the
seed (its own stream, so archetypes and trees are unchanged): plain, dunes, terraces, canyon, ice
shelves, floating islands (tall plateaus; a height field has no underside), blocks, and the colour-only
art modes wireframe, contour lines and glyph field (their lattice lies in drifting patches of a slow noise mask, `layers/ground-mix.js`: scale, threshold and drift drawn per world, the bass opens the ground, so a visit is mostly lattice or mostly ground). Eight cell types (`layers/land-types.js`) swap in for
38 % of the picks from a stream and bag of their own (`createTerrain(seed, { newTypes: false })` is the
ten-type draw, which the kept worlds equal): crater field, crystal, coral, lava fields, salt flats, stepped
city grid, voxel and ribbon ridges. One gated block in the height shader serves all eight: a jittered
cell grid (size by the type's weight, one feature per cell: bowl, cone, dome, plates, pan, block, column)
plus a warped sine ridge, seven lattice hashes and one noise sample, with the weights per world in two
vec4s the cache picks per tile row. No cell stands within 10 units of the flight line (the camera's; the
channel may lie off it on the offset and away forms); they fade in by 22 (`CELL_CLEAR`). Crystal and
coral press the land toward a low floor, as lava and salt do; lava glows in its cracks and salt lies
off-white (the colour's blend, no texture), and in a cell world the occlusion measures the height over
the low floor, not over the relief the cells press away. Only the cache's height drawings carry the
block, in a second variant a level takes while one of its four worlds has a cell type (both compiled when
the land is built; a level's texel is a uniform, so the five levels share one program per drawing); the rings'
low-octave height (the occlusion's reference) and the cloud sea read
`height(3, { cells: false })`. The cache keys its tiles on the terrain's chain (`key`: seed and options).
Ten archetypes are drawn by the bag as before; six more rows of the same terms (twin rivers, tablelands,
lake district, badlands, sea cliffs, needle range) swap in for 6 in 16 worlds from a stream of their own
(`newTypes: false` draws neither). Within
a world the height field drifts on four knobs (ridges, flood, terrace steps, slide): a new section or the
director's morph event draws a target from the song's lean (the seed) times what the section asks, and
the knobs follow over 12 s. The mirror and
shader read them rounded to 1/32, up to 4 quanta a step, one step per 1.2 s, only when the terrain cache
has redrawn the last step and the budget has not thinned the rings; stale tiles keep their place and are
redrawn nearest first, a few a frame (8 at a plain pace; the cache draws more as the camera's move in a frame grows, up to 32
in a 60th of a second, 20 on the budget's weak land steps, and sits its windows further ahead, `fillOf` and `aheadOf` in `layers/land-cache.js`, so the flight
at its ceiling draws no level at once and shows no hole: `node/voidgarden-camera-moves.mjs` flies the cache at the top speed of each step). The walls take a palette hue per section; `u.cross` lays a river mist.
`?vg-debug=land:<type>` keeps one type, `arch:<name>` one of the sixteen archetypes in every world
(valley, canyon, delta, archipelago, mesas, coast, gorge, spires, highlands, fjord, twins, tablelands,
lakes, badlands, cliffs, needles), `morph:1` runs the drift fast, `ripple:<seconds>` holds the kick's light band at that age ahead of the camera.

[Back to the theme](web-voidgarden.md).

## Far flights

Everything in the scene stands at its place in the world, and the shaders count in 32-bit floats: at a depth of 100000
units a step of a float is 0.008 units, at 276000 (an hour and a half of a fast flight) 0.03. The picture then trembles
from frame to frame and flat faces break into stripes. The camera is not the origin, so nothing but the depth itself can
start over, and a jump of the depth has to be hidden:

- Past `HOME_FROM` (50000, half of where the first stripe was seen) the rig says `far()`, and `scene-wire.js` calls its
  `home()` in the next black: a track change's, at the step that takes the new seed.
- A long mix or a radio station has no track change. The conductor is told that the flight is far, and lets the next world
  change that is not on a drop go through the black there is, a `dip`; the depth starts over at its switch, with the picture
  black since 80 ms and for 120 ms more. In the songs of the checks that is at most 40 s after the flight came far.
- The depth starts over before that step's pose is taken, so everything that keeps a pose of the new world (the ring a
  rewind plays back, the distance a world's surfaces are laid along) has one from the new depth.
- A flat face takes its slope (`dFdx`, `dFdy`) from the place seen from the camera, never from the place in the world, whose
  difference between two pixels is lost first.
