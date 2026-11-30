<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# Void Garden: the scope, the lenses and the marks

The parts of [web-voidgarden.md](web-voidgarden.md) that answer the music most directly: the hero's
oscilloscope, the lenses in the post chain and the track's analysis drawn into the world.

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
feed, or an older daemon whose frames have no `w`, the scope is a flat line that breathes with the
level. Stills and `frame(seed, t)` draw it from `scope-fixture.js`, six windows recorded from the
fake host's synthetic music, so a seed's picture is the same each time.

**Lenses.** A lens is a style drawn inside a shape, one at a time, by the post chain's composite (no
target of its own: the shapes are signed distance fields in the shader, the style a branch on a
uniform, so a lens costs nothing at rest and one style's taps while it runs). `layers/lens.js` is the
pure half and `tsl/lens.js` the shader. The styles are the Ikeda, thermal, 1-bit dither, glyphs,
kaleidoscope, mirror, chromatic split, CRT, pixel sort, slit-scan, posterize, toon outlines, halftone,
fisheye and shattered glass; the shapes are the ring (the main Ikeda form, round the sphere, which
follows it), circle, triangle, hexagon, band, irregular blob, the sphere's own outline, the side strips
and the full frame (for a bar). The director picks a lens per section from the seed and the music: a
section's entry starts a run of picks, each lens runs a few bars and rests a few (a drop's are the
shortest; a full-frame lens one bar), each starting and stopping on a bar's start, and the next pick
follows; nothing is drawn in Calm, while muted or while paused, and `frame(seed, t)`
stays pure (the picks are streams of the seed and the pick's number). The Ikeda is weighted by how
noisy and dense the music reads (the spectral flatness, with the flux's share): about 39 % of the picks of
a noisy dense track and 0.7 % of a quiet one's, which gets the soft styles (mirror, fisheye,
kaleidoscope, thermal, posterize, halftone); the harsh ones (pixel sort, shatter, split) follow the
energy. The Ikeda's inside is columns of data scrolling at their own speeds and rows of bits that
change 45 times a second, half of each column white and half black, so its mean light stays steady. It
is tinted to the palette and part transparent with the land through it, and pure black and white only
on a drop of a noisy track; the pure black and white and the side strips never pass half opaque, whatever the
amount (the first look run: only the harsh barcodes were too much), while the tinted Ikeda keeps 0.88. The toon
style stays about half as long as the others (busy for long), per song and seed like the rest. The old barcode accent is the same field in the side strips, drawn on its own after the lens so both
play together (it keeps its strength, its accent family and its place in the grit step), and the budget sheds a lens with the grit
step. Void Garden has no flash limit, so nothing gates a lens. `?vg-debug=lens:<style>,
shape:<shape>` keeps one on (`pure:1` makes the Ikeda the drop's pure black and white), for stills and look runs.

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
48 glyphs made once, when the layer is first built, from the page's mono face (the mist is the same glyph with a wider
threshold), so nothing is uploaded per frame but six small instance buffers (about 4.6 KB at full capacity). The layer sheds as a whole
at the effects rung (`budget.grit`). It reads the conductor's events and the feed's step through the
frame (`frame.live` and `frame.track`, one hook line in `scene-wire.js`); a still passes neither, so it shows only what
needs no music. `node/voidgarden-marks.mjs` proves each rule.

**Objects.** `layers/objects.js` draws things in the world that come and go at the music's moments, and
`layers/objects-plan.js` is the pure part (`createObjectPlan`: the same seed, events and inputs give
the same numbers, no clock and no randomness but the seeded hashes, nothing allocated in a step). A
seed picks two or three of five categories for its world: space (moon, a ringed planet, a star field, a
black hole, a comet), fire (a bank fire, a smoke column, rising embers), flyers (lanterns, a flock,
kites, jellyfish), abstract art (a Lissajous ribbon, a mobile, a sine sculpture) and two nods of its
own (a neon light-trail bike, a see-through mainframe tower with scrolling text). An object starts at a
section's change or, with a seeded roll, on a bar's downbeat (the section weights the categories: the
sky in a break, the fire, the bike and the dance in a drop); at most three live at once and a kind rests
26 s between two of its own, so the starts of a song are the music's and never a fixed number of bars
apart. Objects on the ground and in the flight line are placed 150 to 200 units ahead, past the haze,
and are over half their brightness for four seconds or more at the flight's fastest, fading in out of the
haze and going before the camera; the space kinds are at a fixed sky distance (their depth follows the
camera, their place across the world stays) so they read as far away, and the moon is not started
while the sky's own night moon is up. The bike starts just behind the camera and races the same way as
the flight, a little faster, overtaking along the bank seen from the side with its trail streaming back.
Four small instanced draws carry it all: shaded discs (the moon and the planet with a lit face and a
terminator from the light's direction turned toward the sun, a hard edge, normal-blended and writing
depth, so a body hides the far half of a ring and the back of a black hole's disc), additive round
sprites (everything made of light; a hue of 4 to 5 is a warm fire colour whatever the cover), soft grey
normal-blended puffs of the fog's colour (the smoke covers), and the tower's text (quads over the
marks layer's glyph atlas, shared: four columns by eight lines on two panes going up a line at a time,
a fifth of the places blank, inside a faint box of dense edge dots). The black hole is a true black
shadow disc plus a lens: the layer projects its place and radius to the screen (`ctx.lensHole`) and the
post chain's composite pulls the picture in around it (a point at radius rho shows what lies r^2 / rho
nearer the hole, falling away by five radii), apart from the one-lens director. Every object reads the
beat's pulse and the loudness for its scale, light and motion. The layer sheds as a whole at the effects
rung (`budget.grit`; the song's place in the plan is kept) and its lights thin with the particles' rung
(`budget.q`). `?vg-debug=obj:<name>` (a kind's name, for example `obj:blackhole`) keeps one in view and
starts it again when it ends; `noobjects` turns the layer off. `node/voidgarden-objects.mjs` proves each
rule.
