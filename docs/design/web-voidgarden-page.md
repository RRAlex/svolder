<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Void Garden: the controls, the readings and the switches

What the page draws over the scene and what it keeps for the listener: the dash, the HUD, the audio features panel, the
menu's rows and the address's readout. The theme's page is [web-voidgarden.md](web-voidgarden.md).

## The dash, the HUD and the panel

**The dash** (`dash-wire.js`, `draw/dash.js`). On a desktop two dark-glass capsules in the bottom corners: left, the
device and `This computer`, then the volume (`−`, the figure, `+`, mute) and the input as one chip that opens a
list; right, the cover and the track (the theme draws the track, because the theme fact `Cover` is the theme's to
show), previous, play or pause, next and the explore keys. On a phone the features chip and one capsule (volume,
play, `⋯`), the sheet behind `⋯` holding the rest, every target 44 px (desktop keys are 34 px with a 44 px hit area
through `::after`). `Device controls…` is the first row of the theme's menu and opens the core's popup; every target
the dash does not draw (power, modes, bands, presets, slots, controls by kind, the computer's points and bypass) is
reached through `core.driver.controls`. A held key repeats by the core's rule (380 ms, then 70 ms, ending at 10 s);
`↑` `↓` step the volume the same way; a hold ends when the side shown changes. No wheel over the volume figure.

**The fade.** The class `vg-dim` on the page fades the chrome by opacity alone, after `fade-after`
seconds (3 by default, 4 on a phone; a hand-set preference). Trouble, a held key, an open list, the
keyboard focus in the corners and a mouse over them hold it up; the input that wakes it only wakes it
(on a touch screen; a mouse's move wakes it before the click). The HUD dims with it.

**States** (the core's `page-mood.js`). `data-mood` on the page is `ok`, `unreachable`, `lost`, `wait` or `nocap`;
the scene dulls and is redrawn 500 ms apart while reading again or resting, the dash is inert while out
of reach or lost, and a quiet line or a card (with `Try now` and `Use this computer`) says so in words. The press
that wakes a
faded card only wakes it.

**The HUD** (`hud.js`, `hud-wire.js`) has three modules of real readings. *Host*: output, format, the
computer's EQ with its curve as a 64-value sparkline over -12 to +12 dB, crossfeed, virtual speakers,
loudness, VU L and R in dBFS (the RMS from the levels' bytes with a held peak and the over lamp; the
levels stream is held only while Host shows and the page is visible) and the signal path (amber when it
changes the sound, with the PipeWire config chip, drawn whenever the daemon sent a check and opening
`setup`). *DAC*: volume with its bar, input and rate, the profile's own controls by kind and the link
with the signal bars, the model's own words (`−58 dBm live`, `advert`) and 8 s of history. *Amp*: power,
tone, loudness and one bar per meter; none for a declared, unlinked hop, which has no model to read. A
row the model does not carry is left out. Words are DOM text; bars, sparklines and the history are one
aria-hidden 2D canvas over the rows' empty slots. The **director's moments** bring a module in: at the
start every module shows 5 s; a section change shows Host 4 s (a drop the Amp too); a new track the DAC
4 s; the path starting or ceasing to change the sound 5 s and a new rate 4 s, both Host. One module per
slot; one at a time on a narrow window; while the panel is Spread every module is in. A module's strength
is its opacity alone (0.25 s in, 0.4 s out). A top line (device, link words, the verdict or the trouble)
shows on a desktop, fading with the chrome; a phone has none.

**The audio features panel** (`panel-wire.js`, `draw/panel.js`). Panel, Spread or Off (the `A` key and
the Audio panel row cycle it; the driver's `operate('Audio panel', { mode })` writes the preference like
a menu change). The ten features each have a 24-segment bar with a peak hold and ticks and a three-digit
figure; the traces are 18 s with marks at -15, -10 and -5 s, then the lamps, the rate, the seed and Q, in
the scene's own palette. The lit segments carry 12 % less light than the plain accents and each peak hold
is its bar's own hue, a touch brighter (never white); the three accents drift on the scene's time
(periods of 23, 31 and 41 s) a third of the way towards the next accent's hue and back, pure from palette
and time (still on Still). It fades with the chrome (3 s, 4 s on a phone; `vg-dim`) and only input wakes
it; `Pin features panel` keeps it from fading (the preference `panel-fades` is its reverse).
Spread lays the features around the screen (bass, mids and highs as upright meters with a trail at the
bottom left, loud and novelty strips above, centroid and flatness dials, left, right and width rows). On
a phone the chip opens a compact box at the top with two columns and 9 s of traces; a phone turned
sideways takes the phone layout. The traces are the 2D canvas's on both tiers.

All these run on the scene's time (the sum of the steps' `dt`), except the dash's hands (held keys, the
idle fade, the card's seconds), which read the real clock. The HUD's and the panel's classes all start
`vg-h-` and are under `#vg-hud` and `#vg-panel`; the bottom of the screen is the dash's (`--vg-dash-h`).

## Menu rows and preferences

The preferences are under `svolder.theme.voidgarden.<name>`, kept per browser; where the browser keeps
nothing a choice stands for the session (the mount puts them behind a memory layer for the scene's use
and gives the core's back at unmount).

| Row | Preference | Values |
| --- | --- | --- |
| Motion | `motion` | `full`, `calm`, `still` (starts on Full; the system's reduced motion is not read) |
| Audio panel | `panel` | `panel`, `spread`, `off` |
| Pin features panel | `panel-fades` | on by default |
| Detail | `detail` | `auto`, `high`, `low` |
| Renderer | `renderer` | `auto`, `webgpu`, `webgl2` (a change restarts the scene) |
| Slow start | `slow-start` | off by default; a calmer first 20 minutes of music ([slow start](web-voidgarden-slowstart.md)) |
| (hand-set) | `fade-after` | seconds |

## The readout and its switches

`?vg-debug` shows a readout whose first line names the tier; `?vg-debug=nosky,noland,noriver,noflora,
nobeacons,nohero,noparticles,nomarks,noobjects,nopost,nodash,nohud,nopanel` also turns the named layer or part off from
the first frame, to find on a phone what costs the most. `visit:<n>` opens on the scene of that number, the one the readout shows ([worlds](web-voidgarden-worlds.md)). The query rides through the core's routing; a
fragment does not. A style word forces nothing without its world or lens (`world:tunnel,tubeform:hex`). `lens:<style>` and `shape:<shape>` keep one lens on in any section, in Full motion; `shot:<name>` keeps one camera shot on
(`shot:plain` is the old flight with none), `cut:1` cuts on every shot change and peak and `cut:<kind>` cuts of that kind only (the flight note);
`river:<pattern>` keeps one river pulse; `obj:<name>` one object (the content note); `land:<type>` and `morph:1` one land type and its drift, `land:<waves|pipes|grooves|garden|clouds|whirl|stairs|arches>` one of eight drawings of new lands in the ground's place (`proto/`; no seed has them),
`arch:<name>` one archetype, `ripple:<seconds>` holds the kick's light band at that age; `light:<cue|off>` one light cue; `dof:<0 to 1>`, `aa:<none|fxaa|smaa>`,
`ash:light|dim`, `shafts:on|off`, `haze:off` (the atmospheres note); `sky:<mood>` and `program:<name>` one sky mood and one palette program; `part:<intro|build|drop|break>` holds the camera in that song part and `fly:<now|fast|faster>` picks how fast the flight goes ([flight](web-voidgarden-flight.md)).
Each lane's note holds its words: `arc:<on|off|all|waves|rows|sparks|bows|tune|moons>[-form]` what a song puts on top, `arc:moons-<rock|crystal|metal|mirror|glass|gyro>` its stones ([arc](web-voidgarden-arc.md)); `formmorph:1` ([lens forms](web-voidgarden-lens-forms.md)); `bands:<thin|pair|sweep|beat>[-turn]` the barcode accent's form ([content](web-voidgarden-content.md)); `slab:<form>`, `slabbody:<body>` and `slabmove:<figure>` the centre's glass body ([centre](web-voidgarden-centre.md)); `tube:sponge|land` the tube's kind, `spongeform:<round|square|hex|flower>` and `spongecell:<small|large>` the sponge's form and cell size ([sponge](web-voidgarden-sponge.md));
`tubeform:<round|square|hex|flower>` the land tube's section, `tubewin:on|off` its windows, `tubefork:on|off` a side bore about 150 units ahead ([flight](web-voidgarden-flight.md)); `spire:<needles|slabs|columns>` the rock spires' form and `spire:<bare|moss|frost>` their cover (both may be asked), `flora:<word>` plants that row everywhere (`flora:crystal` the crystal grove) ([content](web-voidgarden-content.md)); `crystalform:<cluster|spire|shards>` the pillars' crystals and `chimney:<slim|stacked|twisted>` the masts' silhouette (content); `shoal:on|off` forces the sea's glints or draws none ([worlds](web-voidgarden-fill-worlds.md)). `cover-lens:<duotone|halftone|tiles|tint|kaleido|reflect>` keeps that cover effect on, `cover-card:<effect>` draws it on a still from a fixture cover ([cover](web-voidgarden-cover.md)); `slowstart:warm|full|off` pins the slow start's pace ([slow start](web-voidgarden-slowstart.md)). `?vg-gpu=webgpu|webgl2` picks the renderer ([the theme](web-voidgarden.md)).
