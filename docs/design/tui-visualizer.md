<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# The terminal UI's Visualizer tab

The Visualizer tab (`v`) draws what the computer plays from the daemon's analysed frames: five modes
(Studio, Scope, Bars, Waterfall, Meters) and Auto, which picks a mode at the music's moments, in
the colours of the theme's palette, as text (braille curves, block-glyph bars) or as kitty
pictures. What each mode shows and each key does for a user is in the [TUI
guide](../usage/tui.md#visualizer-screen-v); this page is how it works. It sits beside [the
terminal UI](tui.md), whose screens, tiers and key rules it follows, and reads the frames [the
daemon's capture](host-capture.md) makes.

## The data path

```
daemon capture ──► Frame (240 bands x 2, 4 levels, beat, bpm, phase, wave) ──┐
own capture (PwFrames, no daemon) ───────────────────────────────────────────┤
                                                                             ▼
                              App::heard_vis_frame (app/vis_feed.rs)
                              ├─ heard_frame: the Spectrum row, the VU needles, the beat's pulse
                              ├─ Signal::fold      scope, spectrum, bars, waterfall
                              ├─ Measures::fold    Studio's readout
                              └─ Moments::fold     Auto's moments, applied by apply_moment
```

`App::heard_vis_frame` is the one door every frame goes through, from the daemon's stream
(`run/host/frames.rs`) or from the loop's own capture. It folds the frame as `App::heard_frame` does
(so the device screen's Spectrum row, the needles and the beat pulse read the same frame) and then
into the tab's three readers, each of which is plain state that takes the frame and never reads a
clock. The three fold whenever frames flow, on every screen (Auto follows the music off the tab); only the
tab's drawing, its pictures and its fast pace wait for the tab to show:

- `Signal` (`visualizer/signal.rs`) holds what the renderers draw: the two scope traces (256 samples
  each, from the first rise through zero, with the last six kept for a picture's afterglow), the 240
  bands as 0..1 (the byte's dB scale, from the analyser's floor of -72 dBFS to 0), 26 bars with held peaks, and the
  waterfall's steps. It is told the time a frame was heard, which is all that makes it stale: after
  500 ms without one `Signal::fresh` is false.
- `Measures` (`music/measures.rs`) folds the frame into Studio's readout over the frames it keeps.
- `Moments` (`music/moments.rs`) finds Auto's moments; its time is the count of frames.

`Measures` and `Moments` count frames, 30 a second, and read nothing but the frame; the `Signal` is the
only reader that is told a time. A change of the title, the artist or the album of Now playing is told to
`Measures` (the bar count starts again) and `Moments` (a NewTrack), not for the first track met.

### The wave rule

The sample window (`Frame::wave`, 1024 signed bytes) goes out as 1024 numbers in the JSON line, about 3 kB a frame, so the
daemon sends it to a joined TUI only while the tab shows. `HostLink::steer_frames` asks for the frames
with `wave` set when `App::visualizer_on_screen` (the tab is the screen and host audio shows; a box over it
does not count, so a box never swaps the stream) and the daemon lists `host_wave` among its features (`App::wave_offered`, read when the daemon
answers). A change of that answer reopens the connection make before break: the open stream keeps
feeding until the new one's first event has come, so the loop's own capture never restarts for it.
Leaving the tab asks again without the wave. A daemon without `host_wave` ignores the flag; its frames
carry no wave, and `heard_vis_frame` is told so (`with_wave` false). The message follows the daemon's
answer, not the last frame: while `wave_offered` is false, Scope and Studio's scope say
`needs svolderd 0.42.0`, and a wave-less frame of a daemon that offers the wave draws flat traces. The
`No frames` and `No capture` messages wait half a second after the tab shows. With no `host_wave`, the
Readout's `Corr` row says the same and `Width` reads `—`, and every other mode draws from the bands
and the levels. The wire side is in [the daemon's
capture](host-capture.md#over-the-socket).

A TUI with no daemon runs `PwFrames`, the daemon's own `Analyser` on its capture, while the tab shows,
so its frames carry the wave; with the tab away it records blocks as before (`PwRecord`). The capture
target is the host's default sink whenever the tab is shown (`App::capture_target`).

### Idle and moving

The loop redraws at `FAST_TICK` (33 ms) while `App::visualizer_moving`: the tab is shown, its signal
fresh and a frame with either channel's RMS above -55 dBFS heard in the last 3.5 s (the time a bar's
peak holds and falls). Otherwise the loop keeps its idle tick (250 ms): a stale signal or a stretch of
silence is drawn still and costs nothing.

### The text Waterfall on the wire

A Waterfall step moves every row, so a frame that sends the rows again sends the whole pane in two
true colours a cell: about 110 KB a step at 120 by 40, 1.7 MB a second, which a terminal that shows
what it has read part-way (VTE: Ptyxis, GNOME Terminal; no synchronized output) shows torn. Instead
the loop moves the rows with the terminal's own scroll and sends only the new top row, about 2.7 KB
a step:

- Before a frame that draws the text Waterfall (`screens::visualizer::waterfall_text`: the tab
  shown, the Waterfall in force, music to draw, no box and no picture over it) into the cells the
  last frame drew it in, `waterfall::scroll` scrolls those rows of the whole width down by the pairs
  begun since (`ESC [ top ; bottom r`, `ESC [ top ; 1 H`, `ESC [ n L`, `ESC [ r`: insert-line, which the
  Linux console has where it has no scroll-down).
- ratatui's last frame is made to read as the moved screen, so its diff sends only what changed: the
  loop keeps the screen of the frame that drew the Waterfall (`waterfall::Shown`), moves its rows the
  same way, blank rows in at the top, and puts it behind the buffer the next frame draws into with
  two `Terminal::swap_buffers` (the buffer that comes back is the one the next `Shown` is copied
  into, so a frame allocates no screen).
- Nothing moves unless the last frame drawn is that frame (`Frame::count`), the screen is the same
  size, the cells are the same and fewer rows moved than they hold; inside tmux (`TMUX` set), which
  keeps its own copy of the screen, it never does.
- `terminal::FrameBackend` is crossterm's backend with the scroll written into the frame's buffer
  rather than flushed on its own, so the scroll and the rows drawn after it reach the terminal in
  one write.

The tests replay the bytes through a terminal model (`vt100`) and check every frame against a whole
draw, through skipped frames, another mode, a box over the pane, a frame drawn in between and a
resize (`bins/svolder/src/tui/visualizer/tests/text_waterfall.rs`), and through the loop
(`bins/svolder/src/tui/run/tests/waterfall.rs`).

## Layout and geometry

`screens/visualizer.rs` lays the screen out with the tiers of [the terminal UI](tui.md#the-look)'s
`layout_tier`: the header and the strip, the mode pane, a gap row in the tall tier, and the Now
playing pane (3 rows). The mode pane takes every spare row. At 80 by 24 it is 19 rows with an interior of 78 by
17. A mode's text is drawn into the pane's interior (Studio draws its own three panes over the whole
pane); with nothing to draw the pane says why in its middle and draws no mode.

- **Scope**: left and right split the interior rows evenly, an odd row left blank between them; each
  trace is a joined braille line, 15/17 of half its height at full scale.
- **Bars**: always 26 bars, log-spaced from 25 Hz to 20 kHz, each the loudest band that falls in it
  (a narrow slice takes the band nearest its middle). The pitch is `max(3, cols / 26)` and a bar is
  `pitch - 1` wide, the block centred; the segments are `min(rows - 2, 30)` with a floor row and the Hz labels (31, 125, 500, 2k, 8k, 16k)
  under them; the block of segments, floor and labels is centred vertically, the spare rows blank
  above and below it (the odd one above), and a picture covers only the segment rows. A lit segment is `▃`, a ghost
  the same glyph dimmer, a held peak `▁▁` in the text colour. A peak holds 600 ms, then falls 0.35 of
  full scale a second.
- **Waterfall**: every interior row holds a pair of steps, a step being one analyser frame's bands (30 a
  second), the newer in the upper half, the newest pair at the top; 256 steps are kept. Rows hold whole pairs counted from the first step, so a row keeps its pair as it falls: a
  step that starts a pair fills both halves of a new top row, the next completes it in place, and
  the rows move down one at a time, 15 a second.
- **Meters**: a face is a braille dial in a rounded box, an arc over a 100 degree span with the 0 to +3
  VU zone doubled in the alert colour, ticks and labels, a baseline and the needle at the engine's
  deflection (pivot at 1.28 of the face's height, radius 1.056 of it). A box is
  `min(74, ((cols - 2) / 2) & !1)` wide (36 interior at 80 columns), its interior `w / 4` rows,
  shrunk until the face, its two edge rows, the lamp row, a blank and the reference row fit; under
  12 cells wide it draws nothing. The block of faces, lamp row, blank and reference row is centred
  vertically, the odd spare row above, and a picture covers only the faces' rows. The lamp is the engine's over lamp and the reading its needle's
  VU (`host.vu`), `< -20` below the scale; `[ − ]`, `[ + ]` and the glow word are hit areas whose
  columns come from `text::meters::layout` for the reference's width.
- **Studio**: the Scope pane takes 40 % of the rows (at least 9, leaving at least 10), Spectrum and
  Readout the rest, the Readout 30 columns wide and Spectrum the width left. In the tall tier a blank
  row goes between the readout's groups (levels; LUFS; stereo; spectrum shape; tempo) while rows
  allow. Below 38 columns or 6 rows it draws no panes. Its panes' top borders are drawn by the mode
  itself, and the title is the frame's (`Visualizer · Studio`, `Visualizer · Auto · Studio`) with
  ` · Scope` added.

## Colour

`VisPalette` (`visualizer/palette.rs`) is the theme's preset as the visualizer uses it, resolved for
the colour depth: true colour uses exact values, 256 colours the nearest cube entry (the pane's own
cell for the pane grey, and a grey kept lighter than the pane for a ghost), 16 colours and
monochrome none at all: every colour there is the theme's role (`Role::MeterOk`, `MeterHot` and
`MeterClip` for a bar's segments by height; `Text`, `Dim` and the rule and title roles for the rest),
and monochrome keeps glyphs only (shades for the waterfall, `L` and `R` marks on the scope, `○` for an
unlit lamp, no ghost segments).

- The **ramp** is the preset's tone curve, else the spectrum stops the theme draws with
  (`[tui.spectrum]`). The **heat** of a waterfall cell is the pane grey and then the ramp; at true
  colour a level takes the nearest of 32 (`HEAT_LEVELS`), so neighbouring cells often share their
  colours and a run of them goes out with one colour change (no banding shows at 32). 256 colours
  keep the cube's own entries.
- **Bars**: amber uses the toned classic analyzer colours by height (green `#3f8a4e` at 0, yellow-green
  `#8aa545` at 0.12, amber `#c4a042` at 0.32, orange `#c4763c` at 0.62, red `#b44a3c` at 1); ice, red and
  neon use the ramp at `min(1, 0.7 h + 0.15)` with the top two segments of every bar in the preset's
  alert colour. A ghost is the lit colour at 10 % over the pane grey.
- **Channels**: the left trace is the accent (the DAC's family colour), the right the preamplifier's.
- **Meters**: the scale takes the DAC colour and the labels the preamplifier's (a cream on `red`,
  whose accents would not read on its zone). The glow sets the face: `subtle` washes it with the ramp
  at 12 %, `filament` leaves the pane, `backlight` fills it with the ramp at 75 % and inks the scale
  and the needle dark (`#1a1208`).

## What Studio measures

Each figure comes from a frame (`music/measures.rs`); silence is -inf dB, and a figure whose input is
missing (the wave, sound, a tempo) is `—`.

| Reading | Over | Definition |
| --- | --- | --- |
| `Peak` | 1 s | the highest sample peak of each channel; an over when the peak byte is 255 |
| `RMS` | 300 ms | each channel's RMS, from the level bytes |
| `Crest` | 1 s peak, 300 ms RMS | the louder channel's peak less its RMS |
| `TP≈` | 3 s | the highest sample peak of either channel; not oversampled, so not a true peak |
| `LUFS≈` M, S | 400 ms, 3 s | BS.1770's K-weighting (the +4 dB high shelf, the 38 Hz high-pass) applied to the 240 band levels at each band's centre, the mean power, offset by -0.691; read once the frames exist |
| `Corr` | 300 ms | the correlation of the two channels from the sample window, -1 to +1 |
| `Width` | 300 ms | the side (left less right) share of the energy, in percent |
| `Bal` | 300 ms | the right channel's RMS over the left's, in dB; `C` within 0.05 dB |
| `Cent` | 300 ms | the centre of mass of the band powers, in Hz |
| `Flat` | 300 ms | the geometric over the arithmetic mean of the band powers, 0 to 1 |
| `BPM`, beat, bar | | the frame's tempo; the beat in the bar counted from the first beat since the bar count started (it starts again after 2 s of silence and on a new track), four to a bar |

`LUFS≈` is not a loudness meter's reading and the name says so: the K-weighting is the filter's
response at the bands' centres, not the filter on the samples, and nothing is gated. Below about 170
Hz the 1/24-octave bands are narrower than an FFT bin and interpolate their neighbours, so a low sine
counts about twice and bass-heavy music can read up to about 1 dB high ([known
issues](../known-issues.md)).

## Auto's moments

`Moments` (`music/moments.rs`) names a moment from the frames and the track changes alone; no clock
ever picks a mode. A level is the power mean of both channels' RMS.

| Moment | Rule |
| --- | --- |
| Start | music after at least 2 s of silence (a second's level under -55 dBFS) |
| NewTrack | the title, the artist or the album changed; a NewTrack waiting survives a short silence |
| Drop | the last 1 s's mean at least 6 dB above the mean of the 8 s before it |
| Breakdown | the last 1 s's mean at least 8 dB under that mean, and above -55 dBFS |
| Section | the 12-band spectrum (20 of the 240 bands each, power mean, in dB) of the last 4 s differs from the 8 s before it by a mean of 5 dB a band or more, for 1 s |

Drop and Breakdown need 9 s of music since the last silence, Section 12 s, so that each compares
what it says. Each fires once and is armed again only once its condition has passed. A moment waits for
a frame that has a beat when the frames carry a tempo, and no moment follows another within 16 beats
(8 s with no tempo). Silence raises none, and drops any moment still waiting but a NewTrack.

`App::apply_moment` maps a moment to a mode, under Auto only: a Drop shows Bars, a Breakdown Scope, and
a Start, a NewTrack or a Section the next of Bars, Waterfall, Meters, Scope, Studio after the one
showing. Auto opens on Bars (`auto_mode`); a moment found under another mode waits in
`pending_moment` and is dropped when the tab is entered or Auto is chosen, so Auto never jumps on
entry. The title names the mode in force: `Visualizer · Auto · Bars`.

## Pictures

`Pictures` (`visualizer/pictures.rs`) draws the panes as kitty pictures where the terminal takes them:
only the kitty graphics protocol (kitty, Ghostty), and only with `visualizer_pictures` at `auto`
(`off` draws text at once; `auto` set later draws text until the next start, the terminal being asked
only at start); sixel, iTerm2 and half-block terminals draw text, as does
monochrome or `NO_COLOR`, and tmux below true colour. The painters (`visualizer/paint/`) draw the same
panes as the text modes into an RGBA `Canvas` (`visualizer/raster.rs`: anti-aliased lines, filled
rectangles, radial glows and a small bitmap font), on the loop; the engine encodes the canvas off it.
The Meters face's base (the wash, the scale) is cached per size, glow and colours, and only the needles
are painted each time. Painting and encoding run only while the tab shows (`Panes::steer`), and leaving
the tab clears the pictures:

- Each pane has a fixed kitty image id (`ID_BASE`, plus 0 for the one pane of Scope, Bars, Waterfall
  and Meters, 1 and 2 for Studio's scope and spectrum), so a picture sent again replaces the last and
  nothing piles up in the terminal.
- A pane gets a new canvas once a frame at the loop's 33 ms pace (30 a second; a frame up to 4 ms
  early counts, as the loop's frames land a millisecond or two either side of it) and while its last
  encode is not running.
  The canvas is the pane's cells at the font's pixel size, scaled down to fit 1024 by 512 with the
  aspect kept, and the terminal scales the picture to the cells: the transmission carries `c=` and
  `r=` (the columns and rows it is shown over), as the protocol sizes a placement from the image's
  pixels otherwise and a picture capped below the cells' pixels would cover only part of them.
- Transmissions are zlib-compressed when the terminal answered the start-up question that it inflates
  them. The
  transmission and the placeholder cells are the Visualizer's own (`visualizer/kitty.rs`), not
  ratatui-image's, so the zlib level is its choice: level 2, as the level-1 streams of the library's
  zlib-rs backend crash Ghostty 1.3.0-dev.
- A picture is drawn only into the cells it was built for: after a resize, or a change of mode, the
  pane draws text until a picture of the new cells has landed.
- Under a box the held pictures stay but the pane draws text.
- A flush of the frame that carried a picture and took over 40 ms is slow; three in a row turn pictures
  off for the session and the pane's bottom border says `text: the terminal is slow to take pictures`.
  A quick flush that carried a picture restarts the count; one that carried none is not counted.

Text parts stay text over a picture: borders, Studio's axes, the Bars floor and Hz row, Meters' lamp and
reference rows. Nothing waits for a picture: the encode runs on a blocking task, a pane with no picture
draws text, and a terminal that never answers the start-up probe (which asks about zlib too, and runs
when `visualizer_pictures` or `cover_art` is `auto`) gets text at once with its keys answered.

## Decisions

The calls the design stands on, as built:

1. Scope is a mode of its own, not only Studio's pane. The modes cycle Studio, Scope, Bars, Waterfall,
   Meters, Auto and wrap; the default is `studio`.
2. Auto's moments are the table above; nothing but the frames and Now playing picks a mode.
3. 80 by 24 is the base layout; larger terminals follow the tiers and give the mode pane every
   spare row.
4. The sample window is asked for only while the tab shows (the wave rule above), as `host_frames` with
   `wave` set and the feature `host_wave`; without it the readings that need it say `needs svolderd
   0.42.0`.
5. A TUI without a daemon analyses its own capture as frames while the tab shows.
6. Studio's panes are 50 and 30 columns wide at 80.
7. The measures are named for what they are: `TP≈` the sample peak, `LUFS≈` the band-level K-weighting.
8. Meters' lamp and reading are the engine's (`host.vu`, `[tui] vu_reference`), the same engine as the
   device screen's VU rows ([the VU meter](vu-meter.md#in-the-terminal-ui)).
9. The choices are `[tui]` keys, written as they change: `visualizer_mode`, `meter_glow`,
   `vu_reference`, and `visualizer_pictures` (`off` at once, `auto` from the next start); the
   Settings box's Host audio tab has a row for each, and the device screen's own spectrum row is
   `visualizer`, labelled Spectrum row.

## Principles

**Nothing runs when nobody looks.** The wave is asked for, and the capture held as frames, only while
the tab is on the screen with host audio shown; leaving it stops both unless something else wants them.

**The readers are plain.** `Signal`, `Measures` and `Moments` take frames and return what they have
found, and a test feeds them frames and checks what they say; the clock is an argument.

**A picture never holds a frame or a key.** The encode is off the loop, a pane with no picture draws
text, and a slow terminal is given text for the rest of the session.

**A mode never invents a reading.** Without the wave the pane says what it needs; without frames it
says why it has none; with host audio off it says how to turn it on.

## Where the code and tests live

- Drawing state: `bins/svolder/src/tui/visualizer.rs` and `visualizer/` (`signal.rs`, `dots.rs`,
  `palette.rs`, `text/` the text modes, `paint/` the picture painters, `raster.rs`, `pictures.rs`);
  tests in `visualizer/tests/`.
- What the music says: `bins/svolder/src/tui/music.rs` and `music/` (`measures.rs`, `moments.rs`);
  tests in `music/tests/`.
- The screen and its keys: `screens/visualizer.rs` (layout, messages, Now playing), `app/visualizer.rs`
  (the keys and Auto's mapping), `app/vis_feed.rs` (the frames' door and the moving test); tests in
  `screens/visualizer/tests.rs`, `app/tests/vis_feed.rs` and the pty cases in
  `bins/svolder/tests/tui_pty/visualizer.rs`.
- The frames: `run/host/frames.rs` (the daemon's stream and the wave), `run/host.rs` (`HostLink`, the
  own capture).
- The manual's frames are read back from `docs/usage/tui.md` by the tests in
  `screens/visualizer/tests/docs.rs`, drawn from one fixed signal; the README's two pictures come
  from `make screenshots` (`tui/screenshots/`).

[Back to the map](../architecture.md).
