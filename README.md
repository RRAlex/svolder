# svolder

Control Schiit Audio devices that carry the Forkbeard Bluetooth LE module from Linux: a CLI, a TUI,
a background daemon, a web UI, Home Assistant over MQTT and an MCP server for AI assistants. Named
after the Battle of Svolder, won by Sweyn Forkbeard, son of Harald Bluetooth.

<img src="docs/images/svolder.avif" width="100%" alt="svolder starting in a terminal: sparks build
the svolder wordmark and fly into the header of a Gungnir 2's screen, where So What by Miles Davis
plays and the VU meters swing; the volume steps up, then the tone-control screen shows the
Sennheiser HD 800 S correction as one band rises, and the Visualizer follows the music with its
scope, its spectrum and a readout of levels, loudness and tempo">

We come in peace: svolder is a fan's homage to Schiit's engineering, and Schiit Audio has not made,
endorsed or reviewed it (see [LEGAL.md](LEGAL.md)). If you find it useful, the best way to say
thanks is to buy Schiit. It knows Schiit's Forkbeard DACs, preamps, amplifiers and phono stages
through a profile per model.

## Before you plug in

svolder is beta software. It has been tested against a fake device, a Bluetooth simulator that
speaks the Forkbeard protocol, and now some real Schiit devices, but not every model. Treat every
first run on a new device as a test:

- Turn the volume down before svolder connects, on the device or on the amplifier after it, and
  start low.
- Try it with cheap headphones or speakers first, and keep headphones off your ears while you try a
  new device, a new version of svolder or a new feature.
- Cap the ways in from other devices: `max_volume_db` under `[web]`, `[mqtt]` and `[mcp]` in
  `config.toml` refuses any volume above it.
- If something sounds or looks wrong, take the headphones off, turn the volume down on the device,
  and stop svolder with `svolder daemon stop`.
- Tell us what happened, with the output of `svolder doctor`, in an
  [issue](https://github.com/RRAlex/svolder/issues).

Confirmed on real hardware: Mimir, Freya+ (reported by users). The other models follow the protocol
and are untested; if yours works or does not, please
[open an issue](https://github.com/RRAlex/svolder/issues).

[LEGAL.md](LEGAL.md) says the same, and you use svolder at your own risk.

## Screenshots

### Web

<img src="docs/images/web-phone.webp" width="32%" alt="The web UI on a phone, the first screen: the
svolder wordmark and the connected pill, the folded Now playing line (cover, title and artist, a
pause button, a next button and a thin progress bar), a Gungnir 2's knob at −24.1 dB with its −,
Mute and + buttons and the clipping-risk note, the visualizer card with its bars, and the top of its
controls, Phase invert"> <img src="docs/images/web-desktop.webp" width="66%" alt="The web UI on a
desktop: the Now playing band across the top, with the cover, the title, the transport, the time and
the signal path on the left and the visualizer on the right; below it the same Gungnir 2 with the
knob, its buttons and its controls on the left and the tone control in EQ mode on the right with its
curve, the band table and the preset list; and under the footer a strip of recent volume bars with
the marks of a Warm and a Sennheiser HD 800 S recall">

<img src="docs/images/web-sound.webp" width="66%" alt="The web UI's Sound popup open on its Tube
tab, over the dimmed page: the tabs EQ library, Loudness, Crossfeed, Virtual speakers and Tube (with
a green dot), the stage switched On, the note that the whole chain plays 4.5 dB lower, the Voicing
OTL and the Modern OTL preset, the tubes 6N1P into 6N6P with the tube number 1 and Roll a new one,
the Amount slider, Drive follows volume, the Even/odd, Warmth and Sag sliders, Back to stock values,
and the folds Headphone load and Imperfections">

### Web themes on a phone

<img src="docs/images/web-phone-paper.webp" width="48%" alt="Paper on a phone: squared paper with a
serif Gungnir 2 title, the volume −26.1 dB in red with a ruler, written controls (− quieter, mute,
louder +), the tone graph with its five bands and the first rows of the band table"> <img
src="docs/images/web-phone-signal.webp" width="48%" alt="Signal on a phone, scrolled: the signal path as a
strip along the top with This computer, the Gungnir 2 chosen and an amp, then the tone graph, the
mode, the input and the presets, with the Now playing bar pinned at the bottom"> <img
src="docs/images/web-phone-signal-vu.webp" width="48%" alt="Signal on a phone, on the computer's
side of the chain: the signal path strip with This computer chosen, the volume 42 %, and two
backlit VU meters, L and R, with their needles on the 0 VU scale and a lit peak lamp on L, the
reference 0 VU = −18 dBFS and the tone section below"> <img
src="docs/images/web-phone-nightdrive.webp" width="48%" alt="Night drive on a phone: a striped sun
over a dusk sky, the live spectrum as cyan mountains and a floor of lit cells rolling toward you, the
volume −26.1 dB as a large neon number under the device line and the EQ gains, and under the scene
the strip with − Mute +, the input, the track, the transport and Device">

### Void Garden

Void Garden is the web UI's visualizer theme (`?theme=voidgarden`, dark only, needs WebGL2 or
WebGPU): a scene that moves with the music that is playing, in eight worlds and thirteen places, with the controls kept
to two corners that fade away. These two stills are single frames with the controls hidden: the ball
of mirrors in a cave as a song builds up, and the wheel of glass drops in space, each ring playing one
voice of the song.

<img src="docs/images/voidgarden-cave-ball.webp" width="49%" alt="Void Garden, a cave on a desktop with
the controls hidden: a large ball of mirrors near the camera, two belts of its small mirrors lifted off
and circling it, some of them lit turquoise and white, beside a curved pane of green and pink bars of
light, over blue ground with branching veins of light"> <img src="docs/images/voidgarden-space-wheel.webp"
width="49%" alt="Void Garden, the space world on a desktop with the controls hidden: rings of glass drops
in red, blue, white and yellow round a small pink orb, a few of the drops glowing brightly, before a dark
rose and green nebula with small rocks">

### Terminal

<img src="docs/images/dac.webp" width="49%" alt="The device screen of a Gungnir 2: its controls
with the volume bar's clipping-risk zone, transport with the track's time, the Path row with its
hops and the DAC's volume and tone control in yellow, and spectrum, the tone control, and the
status with the link history, the level's source, Now playing So What by Miles Davis and the L and
R VU meters with their needles on the 0 VU scale"> <img src="docs/images/tone.webp" width="49%"
alt="The tone-control screen of a Gungnir 2 with the Sennheiser HD 800 S correction from AutoEq,
measured by oratory1990, fitted to its five bands: the response curve, the correction's target and
its filters">

<img src="docs/images/computer.webp" width="49%" alt="The tone-control screen on the computer side,
the target switch set to Computer: the response curve of the Bass preset with its correction pane, the
stages strip under it with EQ, Loudness, Space, Tube (on, at -4.5 dB) and Bypass and the EQ's
panel open on its table of nine points, the first one selected"> <img src="docs/images/amp.webp" width="49%" alt="The device
screen of an Aegir 2 amplifier, powered on: its controls, its L and R meters as bars with a class-A
block, the live part filled and a percentage beside each, five minutes of their mirrored history, and
the host's audio">

<img src="docs/images/telemetry.webp" width="49%" alt="The Telemetry screen: every reading an Aegir
2 sends, with its type, value, age, rate and recent history"> <img src="docs/images/devices.webp"
width="49%" alt="The Devices screen listing a Gungnir and an Aegir 2, both connected">

<img src="docs/images/visualizer-studio.webp" width="49%" alt="The Visualizer screen in Studio mode:
the left and right channels' waveforms across the top, a filled spectrum on a dBFS axis below them on
the left, and on the right a readout of peak, RMS, crest, loudness, correlation, stereo width,
spectral centre and tempo, with Now playing Test Pressing by The Fakes under it; the pictures drawn
in kitty's graphics protocol, as Ghostty and kitty show them"> <img
src="docs/images/visualizer-meters.webp" width="49%" alt="The Visualizer screen in Meters mode: two
VU faces, L and R, with their needles on the scale from -20 to +3 with its red zone,
their peak lamps and readings under them, the 0 VU reference of -16 dBFS with its minus and plus
buttons and the glow word subtle, and Now playing Test Pressing by The Fakes under them; the
pictures drawn in kitty's graphics protocol, as Ghostty and kitty show them">

## Install

Get the current version from the [release page](https://github.com/RRAlex/svolder/releases/latest),
for x86_64 and arm64, each file listed in `SHA256SUMS`:

- Debian, Ubuntu, Raspberry Pi OS: `sudo apt install ./svolder_<version>_amd64.deb`
  (`_arm64.deb` on arm64, Raspberry Pi OS 64-bit)
- Fedora, RHEL: `sudo dnf install ./svolder-<version>-1.x86_64.rpm`
- Arch: `PKGBUILD` and the tarball in one folder, then `makepkg -si`
- Nix: `nix run github:RRAlex/svolder/v<version>`
- Any Linux: the `x86_64-linux` or `aarch64-linux` tarball; static binaries, BlueZ only
- Container: `docker pull ghcr.io/rralex/svolder:<version>`

On a Raspberry Pi whose Bluetooth is blocked or whose service is stopped, `svolder doctor` names the
fix; see [Raspberry Pi](docs/usage/bluetooth.md#raspberry-pi).

A package enables nothing: turn the daemon on with
`systemctl --user enable --now svolderd.socket svolderd.service` (from a tarball:
`svolder daemon install`). [Getting started](docs/usage/getting-started.md) and
[The daemon](docs/usage/daemon.md) have every file, a machine nobody logs in to and the container.
To build from source, run `make deps` then `make build` (Rust 1.93 or later);
[CONTRIBUTING.md](CONTRIBUTING.md#build) lists the tools.

## No Schiit device

svolder is also of use on a computer with no Schiit device, and needs no Bluetooth for that. On its
own it has the computer's volume and transport, what is playing with its cover, a check of whether
the sound reaches the output untouched, a spectrum and VU meters, and a computer EQ with AutoEq
corrections, loudness, crossfeed, virtual speakers and a tube stage, in the TUI and the web UI. It
needs PipeWire and its tools (see [Getting started](docs/usage/getting-started.md#install)).

    svolder                       # in the wizard, pick `Use svolder with this computer only`
    svolder web on                # turn the web UI on, once
    svolder web                   # the same in a browser
    svolder status                # output, volume, path, what is on and what plays

A device you add later (`svolder setup`) needs nothing undone. One that is configured and out of
reach does not stand in the way either: the TUI begins on the computer and takes the device up when
it is found.

## First steps

    svolder setup                 # scan, name the device, offer to install the daemon
    svolder                       # the TUI, or the setup wizard the first time
    svolder doctor                # check the host and the daemon, and offer fixes
    svolder status                # every control's value
    svolder set volume -20dB      # set a control by its key; `svolder set mute on`
    svolder eq show               # the tone control; `eq load`, `eq set`, `eq search` AutoEq
    svolder web                   # the web UI, signed in; `web --qr` for a phone
    svolder daemon install        # keep every device connected for the whole login

The web page is served over plain HTTP, on this computer alone until you put it on your network.
`svolder web https on` adds a second, encrypted way in with a certificate svolder makes (your
browser warns once, since nobody vouches for it) or with your own;
[Over HTTPS](docs/usage/web-ui.md#over-https) has the details.

No device at hand: `svolder tui --demo` runs the TUI on a fake device and a throwaway daemon, and
touches nothing of yours. `make demo` adds `--host --web`: the same fake device with your computer's
real audio (volume, player, EQ) and the web UI on a free port, for trying the themes with your own
music; `make demo-safe` is the plain one.

### Home Assistant

The daemon publishes each device to an MQTT broker, and Home Assistant's MQTT integration finds it
on its own. Add a section to `~/.config/svolder/config.toml`:

```toml
[mqtt]
enabled = true
host = "192.168.1.10"     # the broker, such as Home Assistant's Mosquitto add-on
username = "svolder"      # and SVOLDER_MQTT_PASSWORD in the daemon's environment
commands = true           # let Home Assistant change things; leave it out for read-only
max_volume_db = -20.0     # Home Assistant never sets the volume above this
```

Then run `svolder daemon restart`; `svolder daemon status` says when the MQTT client is connected.
With the MQTT integration on the same broker, each device appears with its controls.
[contrib/home-assistant](contrib/home-assistant/README.md) has the broker and login steps and a
dashboard to paste in, and [MQTT and Home Assistant](docs/usage/mqtt.md) has every entity and topic.

<img src="docs/images/ha-dashboard.webp" width="78%" alt="The svolder dashboard in Home Assistant
for a Bifrost 3 on a computer called Desk, in the svolder theme: the faceplate with the volume dial,
the input and the tone preset, and the EQ card with its curve, the five bands and the typed Hz, dB
and Q fields of the selected band on the left; the scenes, the computer's chain of EQ, loudness,
crossfeed, speakers and tube (with its on key, voicing list and Amount slider), and the device's
other controls, Volume down and Volume up among them, on the right"> <img src="docs/images/ha-phone.webp"
width="19%" alt="The same dashboard on a phone: the faceplate, the EQ card with its typed Hz, dB and
Q fields, the scenes and the computer's chain, tube module included, in one column">

### AI assistants (MCP)

The daemon can serve the Model Context Protocol on this machine, read-only unless you allow writes:

```toml
[mcp]
enabled = true            # 127.0.0.1:8737; add writes = true to let it change things
```

Run `svolder daemon restart`, then register it with Claude Code, pasting the token that
`svolder mcp token` prints:

    claude mcp add --transport http svolder http://127.0.0.1:8737/mcp --header "Authorization: Bearer <token>"

[The MCP server](docs/usage/mcp.md) covers other clients, the volume rule and the tools.

### GNOME top bar

On GNOME Shell 50 or 51 an optional extension puts the DAC in the top bar: a box whose light is the
Path verdict, the Bluetooth signal and the volume, with a popup for the volume, input, presets,
computer EQ and scenes. The packages ship it switched off (`gnome-extensions enable
svolder-indicator@rralex.github.io`); from a checkout, `make install-gnome-extension`. On Wayland it
shows after you log out and in. [The GNOME indicator](docs/usage/gnome-shell.md) has the install
steps and what each glyph means.

<img src="docs/images/gnome-indicator-untouched.webp" width="49%" alt="The GNOME top bar with the svolder indicator and its open popup, the sound untouched end to end: a box with a green light, full signal bars and 0 dB, and the popup for a Bifrost 3 at 44.1 kHz with the volume slider, input, DAC preset, computer EQ, a green-green-green Path strip with the line untouched end to end beside it, scenes and Open svolder"> <img
src="docs/images/gnome-indicator-changed.webp" width="49%" alt="The same indicator when the DAC changes the sound: the box has a yellow light and the bar reads -24 dB; the popup shows the Path strip green, green, yellow with the line DAC: volume -24.1 dB, tone control">

## Where the details live

- [Usage index](docs/usage/README.md): every page below, with the transports in one paragraph.
- [Getting started](docs/usage/getting-started.md): install, the front door and the setup wizard.
- [Device verbs](docs/usage/cli.md) and [Equaliser and presets](docs/usage/eq.md): the CLI.
- [The terminal UI](docs/usage/tui.md): every screen and key, themes, effects and the mouse.
- [The web UI](docs/usage/web-ui.md): turning it on, signing in, a phone, its limits, its themes
  (Ember, Paper, Signal, Night drive and Void Garden), the theme menu and Arrange.
- [MQTT and Home Assistant](docs/usage/mqtt.md) and [The MCP server](docs/usage/mcp.md).
- [The GNOME indicator](docs/usage/gnome-shell.md): the top-bar extension, its glyphs and install.
- [The daemon](docs/usage/daemon.md), [the configuration file](docs/usage/config.md) and
  [Transports and Bluetooth](docs/usage/bluetooth.md): the packages, containers, the simulator.
- [Exit codes](docs/usage/exit-codes.md) and [environment variables](docs/usage/environment.md).
- [Known issues](docs/known-issues.md), [the protocol](docs/protocol.md) and
  [the architecture](docs/architecture.md): limits, the wire format and how the code fits.
- [CONTRIBUTING.md](CONTRIBUTING.md): build, test and propose a change; add a device.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md): how we behave, and how to
  report a security problem privately.

## Licence

svolder is free software, under the GNU General Public License, version 3 or (at your option) any
later version, and comes with no warranty: see [LICENSE](LICENSE); [AUTHORS](AUTHORS) says who holds
the copyright. [LEGAL.md](LEGAL.md) explains how svolder was developed, how it stands with Schiit
Audio (it is independent of it), and why a new device or version should be tried at a low volume.
