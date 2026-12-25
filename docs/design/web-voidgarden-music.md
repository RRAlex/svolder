<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the scope and the marks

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
and colours it from the palette by level. Five placements: above the sphere, a ring round it, the
stereo figure (left against right, a goniometer that reaches up to 2.2 radii from the hero's
centre at full scale, bigger than the ring, and never clamped at the screen's edge), an arc under it
turning, and two columns at the sides scrolling. The director picks one when the seed or the
section changes (`placementOf`: pure from the seed, the section, how many there have been and the
stereo width; never the one before), the hero fades the shown one out and the next in over 0.7 s,
and `?vg-debug=scope-above|ring|stereo|under|sides` forces one for checks and look runs. With no
feed, a guest, or an older daemon whose frames have no `w`, the scope is a flat line that breathes with
the level; when frames come without one and none was ever seen, the stereo figure, flat only a point, is
placed as a ring (`placementFor`, in the feed). Stills and `frame(seed, t)` draw it from `scope-fixture.js`, six windows recorded from the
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
threshold), so nothing is uploaded per frame but six small instance buffers (about 4.6 KB at full capacity). The layer sheds as a whole
at the effects rung (`budget.grit`). It reads the conductor's events and the feed's step through the
frame (`frame.live` and `frame.track`, one hook line in `scene-wire.js`); a still passes neither, so it shows only what
needs no music. `node/voidgarden-marks.mjs` proves each rule.

**Objects.** The objects layer (things in the world that come and go at the music's moments) is described in
[web-voidgarden-content.md](web-voidgarden-content.md#objects).
