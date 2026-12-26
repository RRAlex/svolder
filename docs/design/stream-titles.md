<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# Titles from what really plays

svolder follows one media player over MPRIS ([host-audio.md](host-audio.md#the-players)). A paused
video in a browser is such a player, and mpv without its MPRIS plugin is none, so a mix in mpv would
play under the title of the paused video. While the followed player does not play, the daemon
therefore looks for the one other program that really sounds and shows that in its place: the title
its PipeWire stream carries and the program's name, with no cover, no position and no buttons.

## The rule

- **The player that plays always wins.** While it is `playing`, nothing here runs. The moment it
  plays again the display is its own, in the same view that says so.
- **It gives way when paused, when stopped and when there is none.** Then the program that sounds
  stands in for it, if exactly one does.
- **Two programs that sound are none.** Nothing is guessed: the paused player, or `No player`,
  stays, with the words it always had. The player's own streams count as one program that sounds and
  never stand in for it: another tab of the same browser is not told from the paused one.
- **A chime is no second program.** Beside a program that sounded for 3 s within 4 s, one that began
  after that counts only once it did too, so its title stays through a chime, and is given up after
  about 3 s when the other goes on.
- **A program that ended does not count beside the next one.** Of several that sound, those with no
  running stream in the last read are left out, so with one player process per track the next title
  follows the last. Alone, it keeps its title for the 8 s below.
- **svolder's own sound is no program's**: the intro of the terminal screen (application name
  `svolder`) is neither listened to nor counted.
- **Only a program's streams into the default sink count**, directly or through the computer EQ.

## Hearing it

Whether a stream runs says nothing: a browser tab can hold a running stream for hours and send
silence. So the daemon listens (`crates/svolder-host/src/sounding.rs`), with one `pw-record` per
running stream, tied to that stream by its serial and its `stream.monitor`:

- It records at 8 kHz with `node.passive`, links to the stream's own monitor ports and changes no
  rate, no format and no volume. `state.restore-props = false` keeps WirePlumber from giving the
  recorder a remembered volume or target, and `node.dont-fallback` with `node.dont-reconnect` keep a
  recorder whose stream has gone from being linked to the default source, which may be a microphone.
  The recorder is named `svolder level`.
- Only levels leave the reader: a block of 20 ms is loud when its peak is above -80 dB full scale.
  Nothing is kept and nothing is written.
- A program **starts** to sound after 1 s of loud blocks within 1.5 s, so a notification's ping is
  no program that plays, and **stops** after 8 s without one, so neither the gap between two tracks
  nor the new stream after it takes the title away. The rule is per program (name and process id),
  not per stream.
- A stream that is no PCM (a passthrough film) has no level to hear. While one runs, nobody stands
  in. Above 8 running streams nothing is listened to.

`bins/svolderd/src/host/stand_in.rs` decides when: only while a front end that shows what plays is
there (a web page, a joined TUI, a `subscribe` with `titles`) and for 2 s after the last one left, so
that a page that is reloaded keeps its title. With nobody looking, and with the MQTT client or the
GNOME indicator alone, which name no track and stay for days, no recorder exists. The streams come
with the route's own `pw-dump`, every 2 s; there is no second read.

## The title

`title_of` (`crates/svolder-host/src/route/streams.rs`) makes a title of the stream's `media.name`:

- ` - mpv` at the end goes, as does any program's own name after a dash.
- A path becomes its file name. An address (`https://…`), a name with no letter or digit and the
  names programs give a stream that has none (`AudioStream`, `audio-src`, `Playback`, the program's
  own name) are no title: the program's name is shown instead, once.
- What a player leaves of an address is none either: mpv drops the scheme and the folders, so a
  stream's key would show as `stream.mp3?token=…`. A query (`?key=`, `&key=`) or a name and password
  before an `@` tell it.
- A browser gives no title at all. It names a stream after the page that sounds, in a private window
  too when the page makes its sound itself, and the stream does not say which window it is
  ([known issues](../known-issues.md)). It is told by its name (`BROWSERS`) or by Firefox's audio
  library, which the stream names whatever a browser built from Firefox is called.
- It is another program's text: control characters and the marks that turn the direction of writing
  are taken out, and it is cut at 200 characters. Every front end escapes it as it does a track's.

A new title is followed at the next read of the graph, within 2 s.

## On the wire

A stand-in is a `PlayingView` with `from_stream: true`, `status` `playing`, a `title` and the
program's name in `player` (empty when it already is the title). The key is absent for a media
player. A client from before it reads a playing track with no cover and no length, which it knows
how to draw, and its press is refused by the daemon. Only the title that is shown leaves the daemon;
the list of streams never does.

- **The route** is read for the stand-in's stream, so the path line judges what is heard.
- **A press** is refused while it is shown: `play` would start the paused video over the music.
- **MCP** tells the player's `status` and never a title, so it says `playing`; **MQTT** and
  the GNOME indicator name no track and ask for none, so nothing there changes but the path while a
  page or a TUI is open.
- **`svolder status`** with no device has the daemon listen for up to 2.5 s when a stream runs that
  no track names. When nobody is named it says that no title is known, not that something sounds: the
  daemon does not tell silence from two programs.

## What it does not do

A TUI with no daemon, or joined to one that speaks for no host, follows the media players alone. A
program that gives its stream no useful title is shown by its name. A program in another PipeWire
session, or one that plays into another output, is not looked at.
