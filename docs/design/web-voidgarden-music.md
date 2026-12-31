<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the scope, the marks and the patch bay

The parts of [web-voidgarden.md](web-voidgarden.md) that answer the music most directly: the hero's
oscilloscope and the track's analysis drawn into the world. The lenses and the objects are in
[web-voidgarden-content.md](web-voidgarden-content.md).

**The scope.** It draws the sound itself. The scene holds `core.analysisWave`, the frames feed with
`?with=wave` (opened only while held, so the other themes' stream is the plain one); each frame's `w`
is a window of about 42.7 ms (the last 2048 samples of each channel, averaged in fours into 512
signed bytes a channel, 12 kHz), which `viz-model.js` decodes as `wave` (an `Int8Array(1024)`, left
then right, or null for a frame without it, held between frames). `scope.js` triggers on the left
channel's rising zero crossing (after the signal has been below -3 of 127, so noise round zero does
not fire it) in the first half of the window, found between two samples, so a steady tone stands
still and music dances; it draws the 256 samples after it (21 ms, two periods at 100 Hz) of each
channel, never an invented one. What it can lock: the window is long enough for a whole period of
a tone down to about 48 Hz, so the kick and the bass (from about 60 Hz) stand still too. Under
that no crossing is found in the first half and the trace free-runs; the old 10.7 ms window could
not lock anything under about 94 Hz, which is most of the music. A new window is taken by easing (about 22 ms), the head
before it goes into an afterglow of the last 6 traces that fades by place and by age, and a display
gain (1 to 3 over the window's peak, kept 2 s) fills the picture for quiet music. The CPU lays the
ribbon out each draw (`layout`: clip positions, tone, alpha, side) and the hero's shader only draws
and colours it with its sphere's two hues, their white taken out: the first at rest, the second on the wave's crests. It is dim
enough that traces lying over each other keep their colour. Five placements: a crown
over the sphere, a ring round it, the stereo figure (left against right, a goniometer that reaches up to 2.2 radii from the hero's
centre at full scale, bigger than the ring, and never clamped at the screen's edge), an arc under it
turning, and two columns at the sides scrolling. All but the columns have the sphere's place and size on the screen, a finer stroke on a
small sphere, and go out as the sphere becomes a dot (`FAR`). Most mixes differ little from left to right, which would fold the stereo figure
into a bright upright bar: it has a display gain of its own across (`OPEN`, at most `SIDE_GAIN`), and where it turns back on itself, or stays
narrow, its light is down. The director picks one when the seed or the
section changes (`placementOf`: pure from the seed, the section, how many there have been and the
stereo width; never the one before), the hero fades the shown one out and the next in over 0.7 s,
and `?vg-debug=scope-above|ring|stereo|under|sides` forces one for checks and look runs. Without a
sound to draw there is no trace (`shown`, over `SHOW_S`): with no feed, for a guest, with an older daemon whose frames have no `w`, in a
pause and in a silent passage. It goes in its last shape, so a level line never stands in the picture. Stills and `frame(seed, t)` draw it from `scope-fixture.js`, six windows recorded from the
fake host's synthetic music, so a seed's picture is the same each time.

**Lenses.** The lenses in the post chain (a style inside a shape, up to three at once) are described in
[web-voidgarden-content.md](web-voidgarden-content.md#lenses).

**Marks.** `layers/marks.js` draws the track's analysis as small pieces of the world, and
`layers/marks-plan.js` is the pure part that says what and where (`createMarkPlan`: the same seed,
events and inputs give the same numbers, no clock and no randomness but the seeded hashes, nothing
allocated in a step). A piece is placed in the world ahead of the flight when it starts, never on the
screen, and stays where it is, so the flight carries it past; it fades in out of the haze and goes
before it reaches the camera. There is a river light on each beat (at most ten, the bar's first the
bright one, drifting on the water and pulsing with the beat) and fireflies on the banks that follow the
onset density (kick, snare and hat events, a 2.5 s mean; the count scales with the particles' rung and
halves in Calm). The rest are moments, started by a section's change or, with a seeded roll per
downbeat, by a bar (at most three alive at once, a rest between two of a kind): the bar number cut
into flat ground beside the river as a giant numeral; two beacons on the banks that are the L and R
meters (the feed's smoothed levels), each with its peak left hanging as a light (held 1.1 s, then
falling); the key as a constellation of dots in the sky; the genre written once a track in mist over
the water, drifting apart and dissolving; the section, bar and tempo in tiny type along the horizon;
and the loudness as a thin ribbon laid along the flight for the bars of a build (2) or a drop (4),
at most 7 s, then faded: never static and never on without one. The page names no key, so the key is
the chroma's strongest note of the 240 bands (whole octaves, C2 to just under C7, so each pitch
class has the same number of bands; what stands over the frame's mean, squared, folded to 12 pitch
classes, a 7 s mean; an even or tilted spectrum names no key; a minor third that leads a major one says minor), and the genre reads the player's tags from
`host.track.genre` (the player's `xesam:genre`; a track without one writes no mist). Lights
are one instanced world-size sprite draw; letters are instanced quads over a signed-distance atlas of
48 glyphs made once, when the layer is first built, from the page's mono face drawn four times larger each way (the distance is taken from that raster, so a letter drawn much larger than its cell keeps a smooth edge) (the mist is the same glyph with a wider
threshold), so nothing is uploaded per frame but six small instance buffers (about 4.6 KB at full capacity). A phone sheds the layer as a whole
at its effects rung (`budget.grit`). It reads the conductor's events and the feed's step through the
frame (`frame.live` and `frame.track`, one hook line in `scene-wire.js`); a still passes neither, so it shows only what
needs no music. `node/voidgarden-marks.mjs` proves each rule.

**Chords and key.** `vj/harmony.js` (`createHarmony`, numbers in `HARMONY`) names the chord and the
key from the analysis frames. It reads the peaks of the 240 bands (a tone's frequency is finer than
the band it falls in), corrects for music tuned off pitch, takes out what a lower note's 5th, 7th,
9th and 10th overtones would add (so one note is not a chord), folds what is left into 12 pitch
classes over about a quarter second and matches the 24 major and minor triads. A chord is named only
when all three of its notes are there. A new one must match clearly better than the held one for
0.35 s (twice that when it shares two notes, as a passing melody note does), and is reported on the
next beat when that is less than half a beat away. Drums, noise, speech, single notes and chords
without a third name nothing. The key is a mean of 12 s of chords matched against the Krumhansl-Kessler
profiles; another key must lead for 30 s before `keyChanged`, so a short bridge is none. The marks
layer's plain band chroma (`bandChroma`) lives in the same module. It advances once a frame, so it
says the same at any step rate. What fools it: a loud melody over quiet chords (wrong chords), a
seventh chord (it may be named as the triad of its upper three notes), and a long bridge in a closely
related key. `node/voidgarden-harmony.mjs` proves each rule.

**Objects.** The objects layer (things in the world that come and go at the music's moments) is described in
[web-voidgarden-content.md](web-voidgarden-content.md#objects).

## The patch bay

`vj/patch.js` decides which sound moves which part of the scene. On one side are eleven sounds (`SOURCES`: kick, snare,
hats, bass, voice, left, right, brightness, chord change, tension, peaks), on the other fourteen things that can move
(`TARGETS`: the ground's light, the trees' lean, the plants' light, the water, the sky, the weather, the beacons, the
city's windows, the centre piece with its swarm, the blobs, the abstract world itself, the colours, the camera, the
lenses). Every scene draws one cable for each target it shows and keeps them for its life:

- the draw is seeded and weighted, not ruled: heavy things lean to low sounds and small bright ones to high sounds, with
  about one cable in six a surprise. A sound has at most a third of the cables, a scene at least three sounds, and at most
  half of its cables in common with any of the last four scenes. A hit
  that has not been heard lately (counted by the time, so music without a beat has none) is hardly drawn for the loud
  cable, and seldom for the others;
- one cable is the loud one (strength 0.8, the others 0.35 to 0.6), always from a sound that comes often;
- a sound is a hit or a level. A hit moves a target by an envelope that falls over the target's beats; a level (each on
  the range it had in the last seconds) makes a hit only when it rises. The voice is what the middle of the stereo picture
  has between 300 Hz and 3.4 kHz.

`vj/patch-view.js` is how a layer gets its cable: `layers.js` hands it the frame it always reads, with the kick, snare
and hat hits replaced by its cable's and its bands and loudness by its cable's level over a rest that breathes with the
music. The beats, the bars and the sections stay everyone's: a layer or world that pulses on each beat pulses on its
cable's hits (`frame.cabled`), one that counts bars goes on counting. A shader reads the same levels from a uniform block of its
target (`ctx.u.to.<target>`), which falls through to the scene's own block for all else. The light rig, the marks, the
objects and the VJ's accents have no cable: they follow the song.

`vj/harmony.js` names the chord and the key, and the chords give the track's three bright colours other places (`LOOKS`,
never a colour of their own), over about a beat: in the lights only (`u.colA`, `u.colB`, `u.colAccent`: the sun, the lamps, the lines). The
wide areas (the sky, the gas, the sea, the grid's ground) hold still on a chord and change places at a new part of the song (`TURNS`,
`tones.js`), one role after the other over about two bars; a part that returns has its arrangement again. The colours follow the harmony's slow movement: they turn at most once in
two bars, for a chord that stays most of a bar (after four bars without a turn, half a bar), and only while chords are
heard at least half of the time, so a voice alone turns nothing. A key change moves the starting point for the rest of
the song.

`vj/song.js` tells when a stretch of the song is back. Its return is taken once: the scene that runs takes the leading
colour, the colour step and a little more strength (at most a quarter) at once, and the cables with the loud one too when
the scene is under eight bars old. An older scene keeps the cables a viewer has learned, and the next scene brings the
section's, unless the scene before it had them already. Every later scene of the stretch draws its own, and no scene starts
led by a hue like the one before. Another track forgets all of it, and the chords and the key with it.

Muted, paused or silent, nothing fires; Calm moves everything by 0.7 and lets it fall more slowly; Still,
a page with no analysis and a still picture have no cables at all, so they draw what they always drew, and the colours
stay in the places they had. `?vg-debug=patch:snare>ground` keeps a cable in every scene that shows its target,
`patch:off` gives every layer back the sound it reads by itself, `patch:recable` changes the cables of the running scene
at every return, however long it has run, and the readout lists the scene's cables in words, the loud one first.
`node/voidgarden-patch.mjs` holds the rules.

## Drops, the hot groove and the rests

At Full, the conductor (`vj/conductor.js`, numbers in `TUNING` of `vj/surprise.js`) follows how hard the music is.
Calm, Still and forced debug words keep the plain ways described in [the live VJ](web-voidgarden-vj.md), and this
section is the exception to its "one crazy moment about a minute" and "never two in a row".

- **A drop is a sequence** over 8 bars (`planDrop`), starting on the first downbeat the director has the drop pending.
  A big drop has an event a bar: a heavy hit and a cut first, then moments and hits in turn, swaps between, a second
  cut at bar 4, and `rise`, `bullet` or `sweep` to let go. A small one has two or three. Each is of another kind than
  the one before, one bar long, and one moment and one hit at a time still holds: under a warp or a journey a moment's
  turn goes to a hit, and the next hit's turn to a moment. Nothing in it holds the picture white: no `inverse`, a `negative` lasts half a beat, and the
  drop's world change is no `flash`.
- **A hot groove** (dense and loud now) adds a hit every 8 to 18 bars and swaps more often (still 4 bars apart).
- **A build's last bars** (tension from `holdTension`) bring no moment and no swap.
- **A breakdown** has one accent in 64 bars (a soft hit, or a lens swap), and a quiet section change takes no flash.

## The song's memory

`vj/song.js` says which stretch of the song is playing and whether it was heard before in this track, so a chorus can
bring its colours back. `createSong().step(dt, { frame, director, events })` returns one object, rewritten in
place: `section` (a small number, the same one when the stretch comes back, null until four bars were heard), `times`,
`returned` (true for one step, on the director's bar line) and `strength` (1, then a bit more at each return, bounded).
It keeps no recording and asks no library. Every number is in `SONG`.

- **What a beat leaves**: 23 bytes: the 12 notes' shares and how clear they are, eight coarse bands, the hits on the beat's
  two halves, and the section it was given. The ring holds 3456 beats (20 minutes at 170 a minute) in under 100 KB with all
  that is worked out from it; a longer mix forgets its oldest. The notes are taken from the whole spectrum, tune and bass
  included: the chords' chroma alone made parts in one key look alike.
- **A beat of its own**: the daemon may read the tempo at half, double or two thirds for bars on end, so the memory's beat
  runs on at the song's tempo, and the director's beats only set it right when they fall near one of its own. It runs at 90 to
  180 a minute, so a song under 90 is kept in half beats, and its "four bars" below are two.
- **The comparison**: each beat adds its likeness to every older beat to the running sum of that lag, over the last four
  bars. A stretch that comes back stands out at one lag, at any tempo and wherever the bar line fell. The last chorus may
  come back 1 to 3 semitones higher: that is tried from the older sections' starts, when nothing else explains the music.
- **Leaving a section**: the last four bars look like nothing in it. A loop always looks like itself four bars before, and so
  does a filter that moves slowly, so neither ends a section. A new section gets the next number.
- **A return**: the last four bars look like an older section, better than like their own, and that section was away for six
  bars. A very good likeness is said at once, a fair one when it holds on the next bar line too. Two returns are at least six
  bars apart. In doubt nothing is said.
- **What happens to the memory**: a new track clears it. A pause, a mute, silence, a gap in the frames and a jump of the tempo
  keep it, and the section; nothing is said until four whole bars were heard again. A seek is not announced: where it lands is
  recognised like any other place.
- **What it misses**: parts that the same band plays with other chords only may count as one section; a part that comes back
  more than about a quarter faster, or a good deal slower, is not known again; four bars of nearly the same chords in two
  parts of a song, played alike, can pass for a return.

`node/voidgarden-song.mjs` plays songs made of bars (`node/fixtures/bar-songs.mjs`) through the real features and director and
prints the returns found, missed and invented for each kind of song.
