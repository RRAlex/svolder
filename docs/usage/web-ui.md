<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# The web UI

The daemon's web UI: turning it on, signing in, using it from a phone, its writes and limits, and
the `web` verbs. Back to the [usage index](README.md).

## Web UI

`svolderd` can serve a page for a browser: on this computer, or on a phone on your network. It shows
a device's screen the way the TUI does, with the volume knob, every control the device's profile
declares, the tone control with its presets and band values, the readings and, on an amp, the
meters, and it reads and writes through the same daemon every other front end uses. Everything
under `api/v1/` is private to the page and may change in any release, so a script uses the CLI, the
socket, MQTT or MCP instead. This section is the guide; "web" below is the reference for every
`[web]` key, the refusals, the limits and the `svolder web` commands.

### Turning it on

The page is off until something turns it on; without a `[web]` section, or with
`enabled = false`, the daemon opens no port. `svolder web on` turns it on (and `svolder web off`
off again, see ["web on, web off"](#web-on-web-off)), which writes this to `config.toml`:

```toml
[web]
enabled = true
```

`SVOLDER_WEB_ENABLED=1` in the daemon's environment turns it on where the file has no `enabled`
key, for a container's compose file; an `enabled` in the file wins.

The defaults are `listen = "127.0.0.1:8738"` (this computer only), `auth = "token"`,
`writes = true`, `guest = "none"`, no `max_volume_db`, no `url`, and empty `hosts` and `origins`.
Run `svolder daemon restart`, or reload the running daemon (SIGHUP) to have it read the section; a
reload that leaves `[web]` alone keeps the listener, its port and the pages open on it, and re-reads
the token, while one that changes it restarts the listener, which closes every open page's live
stream (a page opens a new one in two seconds). `svolder daemon status` says where it stands, on the
line after the MCP server's:

```
web: listening on 127.0.0.1:8738 (token, writes)
```

`read-only` replaces `writes` where `writes = false`, `no auth` replaces `token` for
`auth = "none"`, and `, guest read` ends the parentheses where `guest = "read"`. The line reads
`web: off` while nothing turns the page on, and `web: cannot listen on ADDR: WHY` for an address
that could not be bound or a token that could not be had; the daemon keeps its socket and its
devices either way. With https on (see "Over HTTPS"), its own line follows: `https: listening on
ADDR (svolder's certificate, until DAY)`, or `https: cannot serve on ADDR: WHY`. `svolder doctor` has a "Web UI" row for the same state. The TUI reaches it all
from Settings, Connect, Web UI (see ["Connect"](tui.md#connect) under "Settings box"): `Enter` opens
a box that turns the page on and off, moves it between this computer and your network, and makes the
link, the pairing code and the new token below.

### In Docker

The compose file gives the container the host's network, and the image listens on every interface by
default (`SVOLDER_WEB_LISTEN=0.0.0.0:8738`), so the only steps are turning it on (`docker exec
svolder svolder web on`, or `SVOLDER_WEB_ENABLED: "1"` in the compose file's `environment:`, or
`enabled = true` under `[web]` in `config.toml` under `config/svolder` and `docker compose restart
svolder`) and the sign-in, `docker exec svolder svolder web token`. `svolder web --qr` and `web
pair` carry the host's LAN address. Only a container on a bridge network (no `network_mode: host`)
needs `url` in the file, or `SVOLDER_WEB_URL` in the container's environment, the address your phone
reaches, e.g. `http://<host-ip>:8738`, and says so when it is missing. A `listen` in the file still
wins. See ["The web UI in the container"](daemon.md#the-web-ui-in-the-container) under "The daemon".

### Signing in

With `auth = "token"` a browser signs in before it sees anything (unless `guest = "read"`, see
below), by any of three ways:

- **The link.** `svolder web` asks the daemon for a link code and hands the link to `xdg-open`, so
  the browser opens already signed in. The code lasts five minutes and signs in one browser: the
  same link opened a second time lands on the sign-in page and says it has been used. The command
  prints the page's address on standard error, for the visits after that
  (`svolder: opening the web UI in your browser: http://127.0.0.1:8738/`); when `xdg-open` is
  missing or fails, it says why and prints the link on standard output to open yourself.
- **The token.** `svolder web token` prints the token, as `svolder mcp token` does the MCP server's,
  and the sign-in page's Token field takes it (Show uncovers what is typed).
- **A pairing code.** `svolder web pair` prints six digits and says on standard error where to type
  them: the sign-in page's "or pair this browser" field. One code is open at a time, a new one
  replaces it, it signs in one browser within five minutes, and five wrong tries end it.

The daemon counts the addresses of signed-in browsers, as numbers and in memory only (`web clients:
...` in `svolder daemon status`, and the TUI's Web UI box): a guest and the sign-in request itself
are not counted, the next request with the cookie is (see ["What a client
is"](daemon.md#what-a-client-is)).

A link carries a code and never the token. `xdg-open`'s arguments are readable by every local user
while it runs, a terminal's scrollback keeps what it printed, and a QR code can be photographed; a
code is spent the moment it is used and lasts five minutes, where the token is a three-year sign-in.
The code travels in the link's fragment (`#login=…`), which a browser never sends to a server and a
proxy never logs, and the page drops it from the address bar before it spends it. Even so, on a
computer other people log into prefer `svolder web --qr` (below) or `svolder web pair`: the link
`svolder web` opens passes its code to the browser on its command line, which other local users can
read for the second or two before the page spends it.

A browser that signs in keeps the sign-in for three years from the day it signed in, and the cookie
is renewed on every visit, so a page used now and then does not lapse. After the three years the
sign-in page says `Your sign-in on this browser ended after three years. Sign in again.` The
footer's Sign out ends this browser's sign-in only.

`svolder web token --rotate` replaces the token and signs every browser out at once, closing their
live streams and ending every open code; a restart of the daemon signs nobody out, since a sign-in
is a signed cookie and the daemon keeps nothing about it. Open codes survive a change of `[web]`
that restarts the web server, as long as the token is the same; a restart of the daemon ends them.
With `auth = "none"` (loopback only) every browser is signed in and there is nothing to sign in to.

### From a phone

A phone cannot reach `127.0.0.1`. Set `listen = "0.0.0.0:8738"` in `[web]` (or press `←` or `→` on
the TUI box's Reach row, which moves it between this computer and your network and keeps the port),
then run `svolder daemon restart`, or let the TUI's own reload do it. `svolder web --qr` prints the
link as a QR code, then the link itself and `Scan within 5 minutes; it signs in one browser.`; the
phone's camera opens it, signed in. A camera that only previews the QR code can use the link up
before the phone's browser opens it. The TUI's Web UI box notices and shows a fresh link and QR
code with a note, so a second scan works; it does the same when the code ends another way while the
box is open, such as a daemon restart or a token replaced elsewhere. The link `svolder web --qr`
printed is printed once and stays used: run it again for a new one.

The address in the link is `[web] url` when that is set, else the listen address when it names one
host, else, on a wildcard listen, the first up network interface's IPv4 address, skipping loopback
and the interfaces Docker and libvirt make (`docker…`, `br-…`, `veth…`, `virbr…`). On a loopback
listen with no `url` the command refuses: `a phone cannot reach 127.0.0.1; choose your network in
the TUI's Web box, or set [web] listen`. Where no address is found it says
`no address a phone could reach was found …: set [web] url …`. While https is on and does not serve,
the refusal starts with the reason instead (`https: cannot serve on 0.0.0.0:8739: …`), and `svolder
web pair`, which names this computer's address then, says it too.

A phone can also type: `svolder web pair`'s six digits go in the sign-in page's pairing field.
Anyone on the network can use up a pairing code's five tries by sending wrong ones, so when codes
keep ending, use the link or `svolder web --qr`, which nobody else's tries can use up.

The page is served over plain HTTP unless you turn https on. On a listen address off loopback the
cookie, the token typed on the sign-in page and a pairing code cross the network in the clear, so
anyone who can watch the network can copy a sign-in. On a network you do not trust, turn https on
(see "Over HTTPS"), keep the plain page on loopback, or put a reverse proxy in front of it (see
"Behind a proxy"). `svolder doctor` notes a listen address off loopback.

### Guest read

`guest = "read"` lets anyone who reaches the page look without signing in. A guest sees the devices,
their values, the link, faults with their advice, the meters, the strip, the preset names with the
one that is on, and the declared hops with their notes; never a unit id, a passphrase note, a path
or the daemon's version. When the computer's controls or its EQ cannot be used, a guest reads only
that, and why after signing in: the reason can name a file of yours. Of a note on the EQ or one of
its stages a guest reads only that there is one (`the computer EQ has a note; sign in to read it`);
four fixed sentences of the EQ's, such as `level held until the music pauses`, are shown as they
are. A guest opens the Devices popup read-only (see Devices): the device list, the Overview, each
device's facts without its unit id, its signal, key graphs and All readings, and nothing that
changes a device. Of the volume a guest gets the level and where it is going, and nothing of the pages
and programs that move it.

Of the computer's sound a guest gets the live analysis the visualizer draws: the left and right
levels and 240 frequency bands a channel, 30 times a second, with the beat and tempo. This is no
recording, but it is detailed: it shows when something plays and what kind of thing, can identify
music, and speech in it (a call, a voice message) could be recovered in part by someone who sets out
to. The sound's own samples, which Void Garden's scope draws, go to a signed-in viewer only. Looking
at the page is enough to start the analysis. The player's title, artist and cover are shown to a
guest too (see "Now playing"). Turn guest read on only on a network whose users may have all this.

Every control is drawn and inert, a touch on one says `Sign in to change this` with a Sign in
button, and every write answers 401. The header's Sign in button opens the sign-in page, and a link
from `svolder web` or `svolder web --qr` signs the guest's browser in from the guest's page. The
default `guest = "none"` shows a visitor the sign-in page and answers the API 401 with nothing in
the body. With `auth = "none"` there are no guests, since every visitor is signed in, and the config
says so (`web.guest = "read" has no effect with web.auth = "none"`). `svolder web guest on` and
`svolder web guest off` set the key and apply it to a running daemon (see
["web guest on, web guest off"](#web-guest-on-web-guest-off)). The TUI's Web UI box
has the same switch, a Guest view row (`g` is its key), and, while the view is on, draws a second QR
code of the plain page beside the sign-in one for a phone to open (see the TUI's ["The Web UI
box"](tui.md#the-web-ui-box)).

### Writes and the volume

With `writes = false` the page is a read-only dashboard: every control is inert for everyone, every
write answers 403, and the footer says `Read-only: [web] writes is off`. With the default
`writes = true` a signed-in browser changes what the TUI can, and a volume it writes follows the
rule Home Assistant's slider does (see
["MQTT and Home Assistant"](mqtt.md#mqtt-and-home-assistant)), with nothing asked:

- `max_volume_db` is a cap. A volume above it is set to the cap, whatever the page asked. A cap
  below every step of the device (under -80 dB on a Freya or Freya 2, under -64 dB on a Lyr 5 or
  Saga 2) still lets the page turn the volume down: a lowering lands on the quietest step, and a
  raise from a known volume is refused, naming the cap. A touch on the dial during a climb, or a
  write at the current level, is not a raise either and also lands on the quietest step.
- A volume at or below three quarters of the range is written as asked, but a lower one is not
  written over the device's own knob turned below it meanwhile. A raise above three quarters climbs:
  from below, three quarters of the range is written at once and the volume climbs a tenth of the
  range a second from there; from above, nothing is written at once and the climb starts from the
  reading. The knob shows the climb, a dotted arc from the level to its target, the target tick and
  a note.
- A touch on the dial stops a climb the daemon paces, whoever started it, and so does Mute. The
  terminal paces the climb of its own volume bar: any change of the volume and Mute stop that one
  too, a mere touch does not.
- Until the device has reported its volume the dial is inert and reads `–`. A step down asked by a
  button or a key waits for the report; one up is refused with a message.
- What you do on the page counts once and in its order, also over a slow connection. A volume goes as
  far as all presses, turns and drags of every page, program and of the device's own knob take it
  together.
- Without an answer from svolder the page sends a lower volume again for ten seconds, and then says
  that the volume may not be lower. A raise without an answer is given up after ten seconds as well, and
  the page says that svolder did not answer; if it arrives later still, the page takes it back. The time
  a computer sleeps counts. The same is said of a touch at a higher level that is still without an answer
  when the volume is turned down elsewhere: the lower volume stays. Up is refused with a message while the
  page has lost svolder. A page that you hide or leave, or that loses svolder, finishes no raise: it asks
  only for a volume no higher than the one it showed. A raise it had not finished as it lost svolder is
  told like one without an answer.
- Right after a lost link comes back, the page shows the volume from before it until the device
  reports again, and the device's own knob may have been turned meanwhile. A step up is refused
  until then and one down waits, also from a drag round Ember's dial, which goes in steps. A level
  above the one shown goes out as asked, to three quarters of the range first where it is above that; just
  after the device is switched on such a one is not written, so ask again once the page shows the
  level. A level below it waits for the report, about a third of a second, and leaves the volume at
  the lower of the two. After two seconds without a report the level asked for is written, three
  quarters of the range at most. The same holds just after the device is switched on.
- A finger on Paper's ruler or Signal's track may find the volume below it: the device came back
  quieter, or its knob or another front end turned it down. Moving on, it raises nothing until it
  has come down to that level, and from there the volume follows it again, up and down. Another
  press asks for the level it is at, as always.
- Unmuting, powering a device on and raising a gain are not guarded here, as on the TUI and in Home
  Assistant (see "Home Assistant's mute, power and gain are not guarded" in `docs/known-issues.md`),
  but asked for while a lower level waits they go out behind it.

### Over HTTPS

https is a second way in to the same page, on a port of its own (8739), off until you turn it on.
The plain page goes on as before, and neither redirects to the other.

```
svolder web https on
```

writes `https = true` under `[web]`, puts https on your network (`https_listen = "0.0.0.0:8739"`)
unless the file names an address, and prints where it listens and the fingerprints of its
certificate. An address the file names stays, `127.0.0.1:8739` too, which the terminal app writes
for `this computer`. With `auth = "none"` https stays on this computer. The page is the same page
with the same guest rules and the same writes; a browser signs in once for each of the two
addresses, and a sign-in made on one opens nothing on the other. `svolder web --qr` and `web pair`
carry the https address once https reaches the network (`--http` gives the plain one). `[web] url`,
when it is set, wins over both, and a line on standard error says so when it is an `http://` one.

**The certificate.** By default svolder makes its own, which nobody vouches for, so every browser
warns once:

| Browser | The warning | The way past | How long it is remembered |
| --- | --- | --- | --- |
| Firefox | `Be careful. Something doesn't look right.` | Advanced, then `Proceed to … (Risky)` | for good |
| Chrome, Chromium | `Your connection is not private` | Advanced, then `Proceed to … (unsafe)` | a week |

A warning you pass without looking protects against somebody who only listens, not against somebody
who puts themselves between you and this computer. Compare the fingerprint the browser shows with
`svolder web certificate` (or the terminal app's Certificate row): Firefox shows it under `View the
site's certificate`, Chrome under `View certificate` after Advanced. Compare all of it, not only
its ends. There are two, `normal` and `quantum-proof` (the second for browsers that know ML-DSA);
the one your browser shows must match exactly.

**To end the warning on a device**, tell it to trust svolder's certificate. `svolder web certificate
--save svolder.crt` writes the file, which holds no key; take it to the phone in a way you trust,
such as a cable, and install it there as a CA certificate. The https sign-in page and Help, About
offer the same file as `svolder.crt`, for after you have compared the fingerprint. Installing the
page as an app (a window of its own) needs this or a certificate of your own: Chrome does not offer
it after a warning that was passed by hand. svolder's certificate names this computer's name,
`NAME.local`, `localhost`, its addresses and the hosts of `[web] url` and `hosts`, and anyone who
reaches the port can read those names. The authority in the file can vouch only for this computer's names and addresses, the hosts of
`[web] url` and `hosts`, and every name below those names.

A certificate of svolder's lasts two years and is replaced 30 days before its end, after which every
browser warns once more and a device that trusts svolder needs the new file. A changed address is a
new site to a browser, so it asks again and wants a new sign-in; the certificate is not made anew for
it. `svolder doctor` and the terminal app say when the address is not among its names, which matters
only to devices told to trust it; `svolder web certificate --renew` makes one that names it.

**Your own certificate** takes its place when both keys name a file:

```toml
[web]
https = true
https_certificate = "/etc/ssl/home/fullchain.pem"   # the certificate with its chain
https_key         = "/etc/ssl/home/key.pem"
```

One without the other is refused. A key that others can read is refused; one that its group can read
is taken with a note. svolder only reads the two files, looks at them once an hour and at every
reload, and takes a changed pair for new connections, while open ones go on. A pair that cannot be
read or does not match leaves the one before serving, and `svolder doctor` says why; one that is
taken is a line in the daemon's log, with its last day. A browser that trusts whoever signed your
certificate warns about nothing. Two ways to one for a name at home are Let's Encrypt with a domain
of your own, and `tailscale cert` (90 days, renewed by you, and the name becomes public).

**What it does not do.** TLS 1.3 only, HTTP/1.1 only, and no `Strict-Transport-Security` header:
that would bind every port of the address, the plain page with them. The MCP server has no TLS. A
plain `http://` request to the https port gets one line with the https link.

**Turning it off**: `svolder web https off`, or the terminal app's HTTPS row. The plain page goes
on. The certificate stays for the next time, so no browser has to be asked again; `off --forget`
deletes it, and never a file of your own. If the plain page is on your network too, a sign-in typed
on it can still be read, and the token opens both: keep the plain page on this computer and run
`svolder web token --rotate` once. Keep the certificate's key from leaking (a backup, a synced
home): a copy lets its holder pose as this svolder on your network, and `svolder web certificate
--renew` and `svolder web token --rotate` end that.

If https cannot start (its port is taken, a file cannot be read, the clock reads earlier than the
day svolder was built), the plain page keeps serving and `svolder daemon status` says why.

### Behind a proxy

A reverse proxy is another way to HTTPS, with a host name of your own: put Caddy, nginx or Traefik in
front of the plain listener and forward to it. Every address the page uses is relative, so the page can sit under a
sub-path as long as the path ends in `/` (`https://svolder.home.lan/amp/`), and the proxy strips the
prefix. Three things must hold:

- The page's live streams are server-sent events and must arrive as they are sent. They carry
  `X-Accel-Buffering: no`, which nginx follows by itself. A proxy that holds answers back whatever
  they say makes the page lose its link again and again: turn that off for the page's location
  (nginx's `proxy_buffering off`).
- The `Host` header reaches the daemon as the browser sent it (nginx's
  `proxy_set_header Host $host`), or `[web] hosts` names it; a wildcard listen with no `hosts` lets
  any `Host` through. A request carries only a `Host` the daemon answers to (403 otherwise).
- A POST carries the page's own `Origin`, which must match the `Host` the daemon sees, or be listed
  in `origins`: `origins = ["https://svolder.home.lan"]`. A proxy that rewrites `Host` to the
  upstream's address needs it.

Set `[web] url = "https://svolder.home.lan/amp/"` too, so the links `svolder web --qr` and the TUI
make carry the proxy's address, and the cookie goes out `Secure`. With svolder's own https on as
well, the url no longer does that: the proxy has to send `X-Forwarded-Proto: https`, which the
daemon's log and `svolder doctor` say. HTTPS is also what lets "Add to Home Screen" open the page in
a window of its own: browsers install a standalone app only from a secure origin with a certificate
they trust, so over plain HTTP the icon opens a browser tab.

### The page

The header's switcher lists the configured devices, each with its family (`DAC`, `amp`, `preamp`); a
click shows that device, and its address, `./?device=NAME`, can be bookmarked. One device shows its
name alone. The link's pill sits at the right. While the device's link is down, or is back and the
daemon has not heard the device yet (or the page lost its link to svolder), every theme shows the
same small badge, `old readings`, fixed at the bottom left of the window, above a theme's bottom
bar, and named `readings from before the link dropped` (a screen reader is told when it appears);
the first fresh reading takes it away. A linked amp shown from the DAC's page says the same on its
own screen in Signal when its link drops; Night drive's top line also names the DAC's own stage. A
device that is not reachable shows a card over its
screen: `NAME is out of reach` with `Next attempt in N s.`, a countdown and, for a browser that may
write, a Try now button that ends the wait; `Looking for NAME…` for a device with no link yet in
this daemon's run (a daemon restart included: it shows no knob until the link is back), which
carries the same `Next attempt in N s.`, countdown and Try now while an attempt is scheduled;
`NAME refused its passphrase`, which says to run `svolder doctor`; and, with no device configured,
`No devices yet. svolder setup adds one.` (`Using this computer only. svolder setup adds a device.`
with [`computer_only`](config.md#the-computer_only-key) set). Active faults show as one card, `Fault` or `N faults`,
with a line for each: its name and the profile's advice. It is the same on every device, an amp
with no power button included, and the amp's Power section lists none.

**Now playing.** When svolderd watches the computer's music player (the default; `SVOLDER_HOST=off`
or `[host] enabled = false` turns it off, and a daemon with no session bus, as in a container, has
nothing to watch) the page shows what is playing, above the volume and the tone control. On a
desktop it is a band across the page under the header, a fixed height: the cover, the title, the
artist, the album and the player's name, ◀◀ ▶/▮▮ ▶▶, a progress bar with the time played and the
length, and the signal path. On a phone it is one compact line above the volume (cover, title,
artist, a round play/pause and a next, a thin bar along its foot, a small arrow in its bottom-right
corner); a tap on it opens the whole card (with previous too) and a second tap folds it. A title too
long for the line fades at its end and scrolls past in a slow loop (a copy of it follows after a
gap), resting two seconds at its start each time; opening the card stops it. It follows the player
that is playing, as the TUI does, and the page counts the time itself, so the bar moves with no
traffic; a seek or a new track is picked up when the player says so.

While that player is paused or stopped, or with none at all, and one other program really sounds
(mpv without its MPRIS plugin beside a paused video, say), the page shows that program instead: the
title it gives its sound, else its name, with no cover, no time and no buttons. The player that
plays again is back at once. With two programs sounding nothing is guessed and the page stays as it
is; a short chime beside music does not count. The program is listened to only while a
page or a TUI is open; it is shown after about a second of sound and leaves eight seconds after its
last, or sooner when it has quit and another program sounds. The title is the program's own text,
and everyone who may open the page sees it, a guest too. A browser is shown by its name alone
(`Firefox`), because its sound can carry the title of a page in a private window ([how it is
told](../design/stream-titles.md)).

The cover is the picture the player itself publishes (a file it wrote, or Spotify's own cache);
svolder never asks the network for one. A track with no cover leaves its place empty, and the card
does not move: it has the same size with art, without it, and with no player at all, where the card
is one quiet line, `No player`, with no buttons. A sound that plays with no MPRIS player behind it
and that is not named as above (in its first second, say) has no track either: the card says `No
MPRIS player` and draws the Path row from the stream on (`player (no MPRIS)` with a dim `?`), at its
natural height and never folded; with several streams and no player nothing is judged and the row
says `no MPRIS player`. The buttons go to the player that is playing; a guest, and a page with
`[web] writes` off, see the card without them.

The **signal path** is one row from the player to the DAC, the same row the terminal draws. In
Ember it starts with the word **Path**, which is green when the sound is untouched end to end
(the computer's path leaves it alone, the DAC is at 0 dB and its tone control, balance, mute,
phase and NOS filter change nothing, and the PipeWire config check does not fail) and yellow when
something changes it or the check fails; it is plain while something could not be read and when
the sound goes elsewhere. There is no verdict word and no check mark. After the label come the
hops as chips (`player`, `computer`, `DAC USB 1`), and the values they share sit dim in the last
chip: the rate once (`48 kHz`, or `44.1 → 48 kHz` when the computer resamples), the DAC's volume
(`volume 0 dB`), and the DAC's own changes. Only the words of what changes the sound are yellow,
and a chip with a yellow word has a yellow border: that includes the last chip when its values
carry one, since the DAC's volume below 0 dB or its tone control changes the sound. A format that
merely differs (`S16LE` into `S32LE`) stays plain and is not on the row; the label's tooltip and
screen-reader words say the whole (`Path: untouched end to end`, or `Path: untouched up to the
computer's output` with no DAC hop, `Path: the DAC changes the sound`, `Path: the PipeWire config
check failed`), and a hop with something not read has a dim `?`. The label is a button that opens
the PipeWire config popup, but only when the daemon sent a config check: for the connected DAC's
sink, and for whatever output plays while no DAC is connected; for another sink or a route not read
it is plain text. Signal draws the same verdict as before, its colour taken from the end-to-end
result; when only the DAC changes the sound its Path words are the label's words without `Path: `
(`the DAC changes the sound`), in yellow. Where a chip wraps onto a new line it starts bare and the
chip before it ends with the arrow; a value (`44.1 → 48 kHz`, `volume -24.1 dB`) never breaks and no
line starts with `·`. The row with no hops (`route not read`, `no MPRIS player`, another sink or
input) is plain, as in the terminal. Ember's chips name each change in short (`resampled`, `volume
54 %`, `EQ`, `2 other sounds mixing`, `cut to 16 bits`, `dither`, `channels remapped`, `reads 44.1
kHz`); the judge's full words below are what Signal and Paper show and what `svolder host check` and
MCP say. The judge says `untouched` only when every hop is known to leave the signal alone: the
stream and the sink at one rate, both at 100 % and not muted, no filter chain (EQ, loudness,
crossfeed, virtual speakers) in the path, nothing else mixing in, the sink at least as wide as the
stream, no dither, no channel mix or remap, no filter graph in a converter, no ALSA `plug` or `dmix`
and no card that converts, and the rate the DAC reads equal to the one the computer sends. Otherwise
it names what changes it (`resampled 44.1 → 48 kHz`, `resampled 44.1 → 48 kHz (rate forced)` when a
forced clock rate causes the resample, `computer volume 54 %`, `host EQ on`, `loudness on`,
`crossfeed on`, `virtual speakers on`, `EQ pass-through` for the flat chain kept while a stream
plays, `cut to 16 bits (S32 → S16)`, `dither on (triangular)`, `channels 6 → 2 (mixed)`, `channels
remapped`, `a filter inside the sink`, `ALSA plug converts (plughw:0,0)`, `ALSA dmix mixes
(dmix:0)`, `DAC reads 44.1 kHz`) or what it could not read (in Ember a dim `?` on the hop; `DAC rate
not read`, `DAC input not read`, `dither not read`, `forced rate not read`, `ALSA device not read`),
and when the computer plays to another sink it says so in short (`→ Speakers`, or `player →
Speakers` for a player routed elsewhere; the whole sentence, `the computer plays to Speakers`, is
the line's tooltip). Until the daemon has read the route (the first read is under way, or `pw-dump`
is missing) the line says `route not read`. While the DAC listens to an input the computer does not
feed (Optical, Coaxial, AES or BNC) the line says `the DAC listens to Optical` and gives no verdict,
since the computer's stream is not what the DAC plays. So does a Gungnir 2 or a Yggdrasil on one USB
port while the computer is on the other (`the DAC listens to USB 1 · the computer is on USB 2`);
when both ports read connected, or a reading is missing, the line says `both USB ports connected` or
`USB ports not read` and is never `untouched` (in Ember the DAC's chip shows a dim `?` and the label
is plain). A DAC with no input choice (the Eitr 2, the Mesh Card) takes USB alone and counts as on
USB. It never says more than the readings show: svolder cannot see the bits. `untouched` covers what
enters the computer's audio pipeline from the player's stream, the computer and the DAC; what the
player changes before its stream, such as loudness normalization, ReplayGain or its own EQ and
volume (and whether the music is a local file or streamed), happens where svolder cannot look, and
the untouched sentence (`svolder host check`, MCP) says so, and that svolder judges up to 24 bits. A
DAC's page has a path line; an amp's or a preamp's has none. While no DAC is connected and another
output plays, the line and its config check judge that output, with no DAC hop, on the page of a DAC
that is away and on the page with no device; with one of several DACs connected, the page of one
that is away only names the sink (`→ NAME`). On a desktop the card's height is
fixed, so a path with more to say than fits shows a chip of three dots in place of the hops it
leaves out (the label first, always; the chips unchanged go first, then the changed ones, and the
DAC's chip, with the values, last; the dots' tooltip lists the hops left out, and a screen reader
still reads them). While the DAC's own stage changes the sound (its volume below 0 dB, its tone
control on EQ or loudness, its balance off centre) the DAC's hop says so (`volume -3.3 dB`), and
Signal's verdict tooltip, which leads with the label's words, adds what the DAC then does (`the
Bifrost 3 then lowers it by 3.3 dB`, `shapes it with its tone control`, `shifts the balance`).

**The PipeWire config chip.** In Ember the chip is there only when the PipeWire config check
fails: `config 2` after the hops when two of the seven conditions fail (the config changes the
sound, and the `Path` label turns yellow). A check that passes or is not read shows no chip; the
`Path` label opens the popup then. Signal (the player screen and the computer's side) and Paper
still draw a short chip beside the verdict: `config ✓` when all seven pass, `config 2` when two
fail, `config ?` when a line could not be read; Night drive has only the menu row. A chip is a
button: a click opens the PipeWire config popup. It prints the daemon's words and
judges nothing. When the path changes the sound, a `What changes the sound` section under the
seven lines has one row per hop that does (the player, the computer, the DAC) with its words in
the same yellow as the Path row, so a yellow row always has its reason in the popup (a config
that fails alone is explained by its lines); an untouched path has no such section. There is no
chip while no route is read, on an amp's page, when the default sink is not the connected DAC, or
while nothing is judged; the popup then says `config not read`.

**The visualizer.** Beside Now playing (the band's right half on a desktop, a 180 px card under the
volume on a phone, under the meters on an amp's page) the page draws what the computer plays, live,
from the daemon's own analysis of the sound. A tap on the card (or `v` on a desktop) changes the
look: **lumiBars soft** (the default: 240 bars of 1/24 octave, the left channel in a prism and the
right in a rainbow, faded toward the top and the foot), a **spectrogram** (a waterfall drifting
right to left over about 12 s, frequency up the card on a log scale, grey where both channels agree,
tinted cyan where the left is louder and orange where the right is) and **lumiBars** (the same bars
without the fade); a chip names the look for a second, and a tap goes round in that order. The card
and Now playing are translucent like the tone control's panel, so the smoke shows behind them, and
silence draws nothing. The corner button **Graph** shows (it is off at first) or hides the two
channels' curves over any look, each with its **max hold** (the highest level each frequency reached
in the last 2 s, dotted). A look or graph you pick is kept in this browser; until you pick one the
card follows the defaults, and the first time it runs it says `tap to change the look`. It shows
what the computer plays to its default sink; when that is not this device's DAC (another sink, or an
amp's page, which takes no sound from the computer) it says `Playing to <sink>` on the card.

The **Visualizer** switch in the effects menu (below the three levels) turns the card off, and on
again: it is on by default and kept in this browser. Off, the card is gone from the page and the
page asks the daemon for no frames, so nothing is captured for it; on a desktop Now playing then
has the whole width of the band at a lower height, and a phone shows no card. Switching moves the
page once, and nothing else does. A page with no Now playing has no row.

The card costs nothing when nobody looks: the page asks the daemon for frames only while the tab is
in front and the card is on screen, lets the stream go 2 s after it is not (a phone's background
tab, or the card scrolled out of view), and the daemon stops capturing 2 s after that. When no
capture is possible (no `pw-record`, a container, `[host]` off) the card keeps its size and says why
in one quiet line. Ember's Device fold-out shows `Visualizer delay N ms` while the card runs: how
far behind the quickest one the frames arrive, the median of the last 2 s; up to about 120 ms is not
noticed in the pictures.

While the card runs, the effects follow the music too: the Glow's brightness rises above the
volume's with how loud it plays and falls back when it stops, and the smoke puffs from the knob on
each beat, on time. Both are the volume's alone when the card is hidden, the tab is in the
background or no capture runs, and Off shows neither.

**A device's facts.** At the foot of each device's screen (Ember's quiet `Device` fold-out, Paper's
written word, Signal's and Night drive's button) stands *Device settings…*, which reads *Devices…*
for a viewer who may not write (a guest, or a page with `[web] writes` off); it opens that device's
page in the Devices popup, read-only for that viewer. Ember's fold-out also holds `Visualizer delay`
while the card runs. The page says the product with its product id, the unit id, the firmware and
the DSP build the device reported (`3 (advertised)` and a dash until it has, the first being the
build the device advertised), the profile it is read through, the link (`connected`, `disconnected`,
then `passphrase refused` or `readings stale` where that holds, joined by ` · `), the signal
strength and the passphrase note. The signal reads `−62 dBm advert, 3 min ago`: where it was
measured and how long ago, and `—` while the daemon has never heard one. Under the key graphs **All
readings**, a disclosure that starts closed, holds a table of every reading the daemon holds, named
or not (never the one that echoes a passphrase change, which carries the code), with its function
address, the profile's name for it (`?` when it has none), its value and how long ago the daemon
heard it. The ages count up on the page. The part is sent again when a fact or a value changes (at
most once a second; an amp's meters, which the page shows live, do not count, so their rows in the
table are as they stood when the part was last sent), and when a reading is heard again with the
same value in a later minute, so "Heard" for a value that does not change is accurate to about a
minute; opening the page reads it afresh, so the table is current when you look.

The **Identify** button on that page (not shown for a device whose profile offers no identify, the
Mesh Card; present but off, with its reason beside it, while the device is not connected) asks the
unit to show itself, to tell one from others. The page answers with a popup: `Identify sent`; `Just
sent — wait 2 s` when one went out within the last two seconds (nothing is sent); or the daemon's
words when the device is down (`device not connected, next attempt in N s`). It is a write, and what
the unit does on the command (a blink, a timed cue) is not verified on hardware yet. A guest or a
page with `[web] writes` off has no Devices popup; the only Identify it still sees is Signal's, in
the amp area, which is inert there.

When the page loses its stream the controls dim and the pill says `Reconnecting to svolder…`; when
the stream returns, that notice goes. When a device's link comes back (its `is out of reach` card
goes away) the pill's dot rings once and a toast says `Reconnected to NAME`; a first link, a daemon
reload, or a `Looking for NAME…` or passphrase card in its place shows no toast.

**The volume knob.** Click the ring to set the volume where you click: the step the click's angle
stands for along the dial's sweep, written under the same rule as any other (the cap holds, a click
above three quarters of the range climbs). A click below the level shown can only turn the volume
down, also where another hand has moved it meanwhile. A click while a climb is shown only stops it;
the next click jumps. A click in the gap at the bottom of the dial, in the centre, on the readout
(its number, unit and the line under it) or out beyond the ring does nothing, and a press that moves
6 px or more is a drag.

Or drag round the dial, turn the mouse wheel over it, press − and + (a held button repeats after
about 0.4 s, then every 70 ms; before a device that takes its volume step by step, the Kara, a held +
stays at most two steps ahead of it, so the volume stops soon after you let go), or focus it and use `←` `→` `↑` `↓` for one step, Page Up and Page
Down for eight and Home for the lowest. A device with a silence step has a detent there: crossing
between silence and the step above it takes four steps of travel, so a wheel or a drag does not fall
into silence by accident. Mute is the button between − and +.

A turn of the wheel that scrolls the page goes on scrolling it when the dial, or a point of a tone
curve, comes under the pointer, in every theme. So does one during which something above the dial goes and
the dial moves there. Let the wheel rest for half a second: the next turn is the dial's. Quieter does not
wait: turned back down, the wheel lowers the volume at once.

The dial lights its ticks up to the level and draws the cap's tick, a red zone where a boosting EQ
curve can clip, and, while the volume climbs, the target; a note under it says what a boost peaks
at, in a slot that is kept for it so that its coming moves nothing below. The cursor says how the
dial moves: over its centre it is the up-and-down arrow (the centre drags up and down), over its
ring a pointing hand (a click sets the volume there, a drag turns it and the hand closes while it
does), and, while the volume climbs, the busy arrow over the rest of the page. The wheel steps
either way.

**Messages.** What the page has to say, such as a refusal, a saved change, a lost link or the
climb's words (`Climbing to −1.0 dB, a tenth of the range a second. Touch the dial or press Mute to
stop.`), comes as a popup at the bottom right (centred on a phone), above the strip. Up to four
stack, the newest at the bottom, each leaving after about two seconds, except the climb's: it stays
six seconds from when it was last said, whether the climb ends sooner or runs on, and newer words
replace it in place; a touch on the dial or Mute that stops the climb, or a lost link, takes it away
at once. A popup never moves the page.

**The tone control.** The mode is a three-way switch (Flat, EQ, Loudness), the curve is drawn as the
device would play it (while the mode is Flat, a faint line shows what EQ would do, and stepping a
band switches the mode to EQ with a toast), and under it the band table gives each band's frequency,
gain and Q in the wording every front end uses (`40.4 Hz`, `+1.45 dB`, `0.50`). Choose a band and
its editor shows a stepper for each value, − and + that repeat while held; tapping the value types
one instead, in its unit (`1200 Hz`, `-3 dB`, `0.7`): `Enter` writes it, `Esc` puts the old one
back, and a value the device cannot take is refused with a popup, or set to the nearest step it has.

With a mouse, the curve's points are handles. Press a band's point and drag it: across sets the
frequency, up and down the gain, and the curve, the peak line and a label beside the point (`1200 Hz
· +1.45 dB · 1.40`) follow at once while the device follows the pointer. A drag keeps each direction
still until the pointer has gone a few pixels along it, so a sideways sweep does not change the
gain. The gain also sticks at 0 dB while the pointer is within a few pixels of the 0 dB line, so
a band can be put back flat without hunting for the step; past that it follows the pointer again.
Press with the right button and drag sideways to set the Q (right widens the bell, left
narrows it), or turn the wheel over a point (within about 20 pixels of it): a notch up narrows it by
one step (a trackpad's small movements add up to a step), and while you keep turning the wheel goes
on with that band even if the pointer drifts off the point. Pressing a point also picks its band in
the table. In Flat the points can be dragged too, and the first move switches the mode to EQ; in
Loudness they cannot. A guest, a page with writes off and a lost connection have nothing to drag.
`Esc` ends a drag where it is; the band stays where the pointer last put it. The wheel away from a
point, or after a pause of a moment, scrolls the page as usual.

With a finger the same points are handles: put a finger on a point (within about a thumb's width
of it) and drag, and the page does not scroll while you do. Two fingers on the graph pinch the Q:
spreading them twice as far apart halves it (a wider bell), bringing them together narrows it. A
pinch sets the Q of the band picked in the table, or, with none picked, of the band nearest the
middle of your fingers; a second finger put down while the first holds a point pinches that
point's band. A finger put down anywhere else on the graph scrolls the page as it always did, and
a pinch on the graph does not zoom the page.

In Loudness mode the Loudness button carries a round − on its left and a round + on its right that
lower and raise the strength, and repeat while held; the strength shows as `strength N` under the
label, and the round buttons are described by it for a screen reader. The three buttons are an equal
third of the switch, except where the screen is too narrow for the Loudness button's words: there it
is wider than the other two. Either way it has one width in every mode, so nothing moves when the
mode changes, and the − and + are touch targets as tall as the button and as wide as their ends.
Nothing below the curve moves in any mode.

**The switch to this computer.** One switch on the page flips the volume and the tone control from
the device you are looking at to the computer `svolderd` runs on: the volume then sets the computer's
volume (1 % a press, 0 to 100 %, never a boost) and its mute, and the tone control is the computer
EQ. It is drawn on every device's page, an amp's too, while the daemon serves the computer, and a
device out of reach does not take it away: on the computer's side the page carries none of the
device's card, dimming or blocking, and Void Garden draws as usual, so the computer's volume, EQ,
crossfeed, speakers, tube and scenes work with the Bifrost 3 off or out of range (the device's
side keeps its card, `Looking for NAME…` or `NAME is out of reach`, with the retry). A page that
finds its device out of reach, with no side kept in the browser, opens on the computer's side (for that
page only, nothing stored) and stays there when the device comes back; a side you kept wins. With no device
configured the switch's other side is `No device`, a stand-in whose side holds the `No devices` card,
and the page opens on the computer's side. Ember puts a pill with the device's name and `This computer` beside
the name, Paper writes `showing: the DAC · this computer` under the title, Signal makes the
computer's hop the switch and keeps its facts (format, other sounds, the path verdict) below, and
Night drive keeps two keys left of the menu button (on a phone one `DAC │ PC` pill in the top left).
Flipping writes nothing, and the side is yours: it is kept in your browser, other viewers keep theirs,
and a guest can flip to look but every control stays quiet. Where the computer cannot be used, a
sentence says why (`computer controls unavailable: no pw-cli on this computer`) in the switch's
place and the device's side stays. While the card says the device cannot be used (off, out of
reach, looked for, refused, no Bluetooth, no device at all; Signal with no device has no switch and
no button) and the computer can, the card has a `Use this computer` button (Paper: `use this computer`),
beside `Try now` where there is one, a guest's too: a press is the switch's own flip, further taps on the
same place within half a second are dropped, and from the keyboard the focus goes to the switch (a phone's
Void Garden: to the key that opens it). While an attempt runs `Try now` keeps its place, quiet, and does
nothing.

In Ember, Signal and Paper things come and go by themselves (the card, a line about the connection, the
song, the switch between the two sides) and move the volume on the screen, also where the page is scrolled
to its end and gets shorter. For half a second after such a move the volume takes no press, so that one
aimed at what stood there a moment ago never makes it louder. The buttons for quieter and mute are heard
at once, and so is the keyboard. The volume in the Controls popup does the same, also for half a second
after the popup has opened, and so do the keys of Void Garden's bar when the switch or the song beside them
goes.

On the computer side, Ember and Paper show the chain under the mode: each stage with its level (EQ
in dB, Loudness in %, Space with its kind and dB, and Tube in dB while the chain holds the stage,
on or off) and the total in the daemon's words, such as `plays −14.8 dB in all`. A stage word opens
the Sound popup at its tab (the Tube word at the Tube tab). `Bypass` turns every stage
off at once and, pressed again, brings back the ones that were on; it is dim while nothing plays (a
tap then shows the daemon's reason) and for a guest.

Signal and Night drive show the same on the computer side. Signal: under the mode chips a strip
names each stage with its level, the Tube stop among them while the chain holds it, and ends with
the total (`plays −14.8 dB in all`); a stage word opens the Sound popup at its tab, and the `Bypass`
chip beside Off and EQ turns every stage off and back as they were, dim while nothing plays. Night
drive: the EQ line after the preset reads `SPACE −7.0 · −14.8 dB` (`TUBE −4.5` joins it while the
chain holds the tube stage), and a `BYPASS` key in the dash sits beside the EQ key (on an upright
phone on the second row). The EQ line's stage words (EQ, SPACE, TUBE) open the Sound popup at their
tab for a writer with a mouse or the keyboard (plain text for a guest; under a finger the line stays
click-through, and the popup is reached from the menu's `Sound…` row); while the chain is a
pass-through the line shows the daemon's words in place of the total. The Bypass chip and key are
dim while nothing plays; a writer's tap still goes to the daemon, and its words show.

On the computer side the mode reads `Off | EQ` (no Loudness). The curve is the points, up to 16:
drag one for its frequency and gain while the sound changes with no gap, turn the wheel or pinch two
fingers for its Q, tap an empty spot to add a peak there, or use `+ Add point`. Each row of the
table has a type (`PK`, `LSC`, `HSC`), a frequency, a gain and a Q you can step or type, and `×`. A
line says `7 of 16 points · preamp −6.0 dB`: the preamp lowers the whole signal so a boost never
clips, and the line says by how much. Off takes the EQ out of the path and keeps the points; editing
while Off turns it on. The presets are the same list as the device's, saved ones included, and
`Save as…` keeps the computer's points under a name. A preset a device's own tone control plays
too would play twice, so the page asks (`Warm is on the Gungnir 2 too: flatten the Gungnir 2 and apply on the
computer?`): Yes flattens the device first, No changes nothing.

**This computer's points.** Flipped to this computer, the table lists the points by frequency, and
the `#` column counts that order. A row never jumps under your finger: the table is put in order
when you let go of a drag, enter a typed value, add a point or recall a preset. The `×` of the only
point left sets it to 0 dB and keeps its frequency, type and Q.

**Presets.** The list shows the presets that fit the device, the built-ins first, with a lamp on the
one that is on and a line above them saying which (`On: NAME`,
`NAME, edited. Save the bands to keep them.`, `Mode Flat: no preset is on.` or
`No preset matches these bands.`).

A tap recalls a preset, whichever front end recalled it last; Save as preset names the device's
present bands (at most 40 characters), and the pencil and bin on your own presets rename and delete
them, asking before the delete (`The bands on the device stay as they are.`); one of those forms is
open at a time, and a preset recalled from the keyboard keeps the focus. A name already taken, or
one a preset cannot have, is refused with a popup. Where `config.toml` cannot be written, the list
says `Saving presets is off: WHY` and keeps recalling.

The page model carries the list as `presets`: `status` (`lead`, `name`, `tail`: the line above the
list), `rows`, `editable` (save, rename and delete show: the viewer may write and the configuration
can be written), `recall` (a recall may be made from here) and `note` (why editing is hidden, for a
viewer who may write). A row holds `name`, `built_in`, `imported` (an AutoEq or file preset: its
bands are fitted, and an overwrite with the device's curve is refused), `on` (the lamp), and `json`
and `rename_json`, the bodies its recall and delete post and its rename posts beside the new name.

**A Loki Max's presets.** A device that keeps presets of its own (the Loki Max) has a Presets list
of its own where a DAC has the tone presets: its three slots, `Preset 1` to `Preset 3`, then the
built-in settings under `Built in`, with a lamp on the setting the six bands read (none while a band
has not reported, and none on a slot: the device does not say which one it holds). A tap on a slot
recalls it, and the device then reports its bands; a tap on a built-in sets the bands to it, the
cuts first. A popup says what was sent (`Recalled Preset 2`, `Bass Boost on`). The page asks nothing
before a recall or a built-in setting, as it asks nothing before a band is moved.

With `[web] writes` on and a signed-in browser, each slot also has a save icon. It opens a question
in place, `Save the bands to Preset 2? What the device holds there is replaced.`, with Save and
Keep: Keep closes it and sends nothing, and the daemon refuses a save whose request does not say it
was confirmed. A guest, or a page with `writes = false`, sees no save icon and its buttons do
nothing. The question stays put while the page is updated, and one question is open at a time.

**An amp** has the meters instead of the knob: one arch of segments per meter on its own scale, with
a line that says why there are no readings (standby, warming up, meters off, no link), and the power
button above its switches and readouts.

**The strip** along the bottom is one bar a second of what the device reports, the last few minutes
and growing: a DAC's volume in its range, tinted by the sample rate and red where the curve could
clip, an amp's louder meter, with a mark where the input, the sample rate or the S/PDIF lock changed
or a preset was recalled; a second without a link has no bar.

**Keys** on a desktop, none while a text field has focus or with Ctrl, Alt or Meta held, and the
arrows on a focused control belonging to that control: `←` `→` change the volume one step, `m`
mutes, `0` centres the balance, `f` sets the tone control to Flat, `p` focuses the preset that is
on, `v` changes the visualizer's look (a guest has it too; it does nothing with the visualizer
switched off), `A` arranges the sections (below), `T` opens the theme picker when nothing covers the
page (every theme has it, a guest too; over an open question, a popup or a theme's own sheet it does
nothing, and in the picker it closes it), Space plays and pauses the computer's player (every theme
has it; not while the focus is on a button, a link, a slider or another control Space itself works,
nor while a menu or a dialog is open, and nothing where the page has no player) and `?` opens
**Help** (below), which lists the keys and says how the curve is dragged. A guest, and a page with
`[web] writes` off, have `v`, `A`, `T` and `?` only, and Help lists just those; `v` is listed only
where the screen has a visualizer card. The footer names a few keys at desktop width.

**Help** is the menu's *Help…* row, or `?` in every theme (not while a field has the focus, nor
over a question, another popup or a theme's own sheet; from the open menu it closes the menu
first). It is open to a guest too and has three pages:

- **Here**: the keys of what had the keyboard focus when Help was opened (the dial, a slider, a
  point of the curve, a list), under the name of that control, then the keys of the whole page.
  After a click on an empty part of the page nothing has the focus, and Here says so and shows
  the keys of the whole page alone.
- **Everywhere**: the keys that work on every screen of the theme, `T`, Space and `?` among
  them.
- **About**: the svolder version (not shown to a guest), the address of the daemon the page
  talks to, and links to the project, which open in a new tab.

Help shows the keys that work now: a key that needs a right the viewer has not, or a control the
screen has not, is left out. On a phone Help fills the screen and shows its list of pages or one
page, with a way back at the top. Escape, the close button, a click beside the box and Back close
it; Back from a page goes to the list first. While Help is open the browser tab's title names it
and its page (`Bifrost 3 · connected · Help · About — svolder`), so the history's entries read
apart.

**Arrange sections** (`A`, or *Arrange sections…* in the menu) is Ember's: it moves the screen's
sections between the band across the top, the left column and the right column. An accent bar
reads *Arranging Ember* with *Reset to default* and *Done*; each section shows a dashed outline
and a ⠿ handle. Drag a section by its handle with a mouse or a finger, or focus a handle and use
the arrow keys (up and down within a zone, left and right between zones); a line shows where a
dragged section lands. The dial, the curve and the controls of the sections are inert until you
finish (the status card, with its buttons, and the Device fold-out stay as they are, and live). A
device whose link is lost cannot be arranged until it is back. *Done* keeps the order, *Reset to
default* puts Ember's own back (kept by *Done*) and Escape puts back the order you started with.
The order is kept in this browser, per device kind (a DAC's is not an amp's), and on a phone it
reads band, left, right. The status card and the Device fold-out stay where they are.

**The menu** is the round button just left of the link's pill (at the top right on a screen with no
pill), on every screen and for a guest too. It opens a small list: first the **Theme** row (the
theme's name, with a small picture; it opens the picker), then the theme's own rows (Ember's are
headed *Ember's effects*: the three levels below, the one that shows checked, and under them, when
the screen has a Now playing card, a **Visualizer** switch, then **Arrange sections…**), then
**Devices…** (the Devices popup, below; read-only for a guest and where `[web] writes` is off),
**Sound…** (below; not for a guest, nor where `[web] writes` is off), **Scenes…** (below; the same),
**PipeWire config…** (below; everyone's), **Help…** (the Help popup, above) and **Sign out**, or
**Sign in** for a guest. Another device is shown from the Devices popup. A click or a tap picks a
row and closes the list, and Escape, `q`, a click outside or the button again close it. By keyboard:
`Tab` reaches the button first, `Enter` or `Space` opens it, the arrows move between the rows (round
the ends, skipping any that is disabled), `Enter` or `Space` picks, and the focus returns to the
button. The **picker** (the Theme row, or `T` from any theme) shows a card for each theme, the one
in use marked; Escape or a click outside closes it, and a pick of another theme changes the page to
it. Each browser keeps its own choice, and `?theme=ember` in the address always gets Ember back. See
[the frame](../design/frame.md).

**Devices** is the menu's *Devices…* row, in every theme, for everyone. A guest and a page with
`[web] writes` off read it: the list, the Overview, a device's state, key graphs, facts, signal and
All readings, and *Show on the page* (it picks the device their own page shows and writes nothing);
there are no settings, no *Make default*, no *Remove…*, no *Identify*, no *+ Add a device* and no
config line, and the daemon refuses every write whatever the page draws. A guest's facts have no
unit id; a signed-in viewer of a page with writes off has it. Their list is the devices the page
knows, kept current as devices come and go. It stays open while you look around and closes with its
×, Escape, a click beside it or Back:

- **The list** on its left names **Overview** and then every configured device, with a full dot
  for one that is connected and a ring for one that is not, and the tag **Shown** on the device
  the page shows, and last **+ Add a device**. On a phone the list is the first screen and an
  entry opens its page.
- **Overview** shows every device at once: its name, whether it is connected (or since when it
  is not, when the daemon knows), and its key graphs over the last 30 minutes. The signal
  strength comes first, then what the device's profile marks as worth watching (on a DAC the
  volume, the sample rate and the input; on an amp its meters and its state). Each graph has
  its name, the last reading and the range it moved in; a reading that did not change, or was
  heard once or not at all, is said in a line of words instead of a flat graph. A device that
  is not connected is drawn dimmed. The graphs are read again every ten seconds. When the
  daemon's `config.toml` changed since its last reload (a hand edit it has not taken), the
  Overview opens with the daemon's words, `config: PATH changed since the last reload: svolder
  daemon reload (or SIGHUP)`, for a signed-in writer only; it goes at the next read after a reload,
  with nothing pressed on the page. When the file is gone the words are `config: PATH is missing:
  the daemon keeps its running configuration; restore the file, then svolder daemon reload`, in
  the same place.
- **A device's entry** opens that device's page: its settings, the same graphs, its facts and
  *Identify*, **All readings**, and **Show on the page** (at the right of the name), which makes it
  the device the page shows. The popup stays open, the tag moves, and Back still closes the popup
  rather than going back to the device before. The page of the shown device says it is the one
  shown.
- **A device's settings** are saved one by one, each by its own control, and say at the control
  when something was refused:
  - **Name**: type it and press Enter or *Save*. A name another device has, or none, is refused
    in words under the field and what you typed stays. A renamed device keeps its page: the popup
    follows it to its new name, the list and the tab's title with it, and when it is the device
    the page shows, so does the page.
  - **Profile**: the button names the profile and opens a list; *Automatic* lets the daemon pick
    the profile from what the device advertises.
  - **Passphrase**: *Change* opens a small form with three choices: *Automatic* (read from what
    the device advertises), *None*, or *A 4-digit code*, which you type (the field is never
    filled in and has a *Show code* switch). On a device that is playing, the page asks first,
    since a wrong code makes the device refuse the link and the sound stops. A passphrase typed
    here, or in *+ Add a device*, travels over HTTP on the local network, like everything else on
    the page, unless the page is served over HTTPS (svolder's own, or behind a proxy).
  - **Make default**: makes the device the one the daemon uses when none is named. The device
    that is the default says so.
  - **Remove…**: asks once, naming the device (and saying so when it is playing), with *Keep*
    chosen; on *Remove* the device leaves the configuration, the popup goes to the Overview with a
    line that says what was removed, and when it was the device the page shows, the page moves to
    the first device left. The device itself is not changed, and it can be added again.
  A setting changed somewhere else (another browser, the terminal) shows on the page within ten
  seconds.
- **+ Add a device** is the walk `svolder setup` and the terminal's `n` run, with the daemon's own
  words, step by step on the page. If a device is connected it warns first, naming it: the scan
  and the passphrase test may briefly disturb its sound (*Cancel* has the focus; *Go on* carries
  on). Then it listens for ten seconds and lists what it hears, a device that is configured already
  saying which one; pick one (a configured unit cannot be picked), name it (the line under the
  field is the name an empty answer takes) and, for a device that turns the automatic passphrase
  away, type its four digits (the field is never filled in and has a *Show* switch). *Back* steps
  back, *Stop adding* ends the walk, and leaving the page (another entry, Back, Escape, closing the
  popup) stops a walk you started. When it is done the page says the device was added and whether
  it is connected, with *Open its page*; on a first install the page behind shows the new device
  too. Only one walk runs at a time: if one was started from the terminal the page says so and who
  started it, and shows its step with nothing to press; a walk of this page that was running when
  you reloaded is taken up where it stands.
- **The facts** under the graphs are the ones the themes' Device fold-outs showed (the product,
  the unit id, the firmware, the DSP build, the profile, the link, the signal), with **Identify**
  under them: it asks the unit to show itself, and on a device that is not connected it is there
  but off, with its reason beside it. **All readings** is a disclosure that starts closed: opened,
  it lists every reading with its value and how long ago it was heard (the last known ones, as
  such, for a device that is not connected); closed, nothing of it is drawn, so a browser's
  find-in-page does not look inside it.

**Sound** is the menu's *Sound…* row, in every theme, between *Devices…* and *Help…*, for whoever
may change things (a guest and a page with `[web] writes` off do not have it). One popup with up to
five tabs under its title, **EQ library**, **Loudness**, **Crossfeed**, **Virtual speakers** and
**Tube** (the order of the filter chain; Loudness and Tube only while the daemon offers them, with a
dot on the tab while the stage is on); the tab you leave is kept open behind the other. The EQ
library tab is about the side the page shows: its title says which (`EQ library · Kara`,
`EQ library · This computer`), and it closes when another device is shown. Its three pages are a row
of pills under the tabs, shown only on that tab:

- **AutoEq** searches AutoEq's index (through the daemon: the page never reaches the internet). Type
  a headphone's name (at most 60 characters); the search is sent after a short pause, or at once on
  Enter. The answer groups the headphones, each a disclosure of its measurements (source, form and
  rig), AutoEq's recommended one first; it says how many headphones matched, how many more were left
  out (*narrow the search*), how big the index is and when its copy was fetched, and the daemon's
  note when it had to use an older copy. Choosing a measurement draws its **preview** for the side:
  a graph of the target (dashed), what the device's bands can make of it (the line), the places
  where they miss it widely (shaded), and the numbers the daemon worked out: the fit, the worst miss
  and where it is, and how far to lower the volume when the bands boost. **Compare with…** lists the
  other measurements of the same headphone and draws the second target (dotted) with its numbers
  beside the first's. For the computer there is no fit: the graph is the correction as the computer
  plays it. Under the preview, a name (the headphone's by default) and **Save as a preset**: it only
  saves, it does not put the preset on, and says so. A name that is taken is refused at the field
  with *Use “NAME (source)”* offered; a refusal of any other kind is worded under the field.
- **Upload a file** reads a parametric EQ file (Equalizer APO text, the format AutoEq writes and
  `svolder eq import` reads; 64 KiB at most) in the page and saves it as a preset named after the
  file, or after the name you type. Save is off, with its reason, until a file is chosen; a file
  svolder cannot read is refused in the daemon's words.
- **Saved presets** lists the presets of the side, each marked *In the library* or *On Kara now*
  (the one the device's bands match), and *built in* or *imported* where it is. **Overwrite with
  current…** writes the device's bands over a preset of your own after one question (*Keep it*
  chosen). It is off, with its reason, for a built-in preset, an imported one, the computer's side,
  a device that is not connected, one with no tone control and one whose tone control has not been
  read yet. The page does not say which preset a device's own slot holds, because the device does
  not say.

While an imported preset is on the device (or recalled and edited) and the EQ is on, each theme's
tone graph shows what the TUI's does: the **target** as a dotted line, the **gap** shaded where the
bands miss it by more than 2 dB (the daemon's spans, never a band of your own), and the fit in
words, `fit 0.9 dB`. Ember, Signal and Paper draw them on their curve; Night drive writes
`fit 0.9 dB` in its EQ line, draws the target as a faint ghost ridge behind the mountains and tints
the floor under the gap (a slow phone gives the ghost ridge and the tint up before it lowers the
density). There is none for the computer, for a built-in preset or in Flat and Loudness.

Recall, rename and delete stay where each theme shows the presets. The terminal UI draws the fit
and overwrites a preset with `u`, and `i` imports a file; comparing two measurements is not there
yet.

**The Loudness tab** sets [the computer's loudness](eq.md#loudness), whichever side the page shows,
and needs the daemon to offer it: with none (an older daemon) the tab is not in the strip. Its
header has the on/off switch (the tab's dot follows it); under it, in order:

- a note saying what loudness is, and a dim "The DAC's loudness is on too." when the device's own
  Loudness is on as well (the two do not conflict; the note says only that both play);
- **Strength**, a slider in percent (0 to 100, steps of 5): while a pointer holds it each value is
  heard (sent as not final) and its release is saved; a key on it is one saved change;
- **Reference**, the volume at which loudness is flat, with `−` and `+` (a press is one step, a hold
  repeats and one change is saved when it ends) and **Use current volume**, which sets it to the
  volume the daemon reads;
- a picture of the stage from 20 Hz to 20 kHz, never above 0 dB, as the daemon plays it now, with a
  faint second line for the EQ and the loudness together while the EQ is on;
- the live readout, in a line and in rows: the volume now, the depth under the reference, and the
  bass, mids and treble gains of the stage (the shelf gains, as `svolder host loudness`
  prints them). While it is off, muted or the volume is unread it says so, and a note from the
  daemon is shown in its words. Off, the controls stay editable but dimmed. While loudness cannot
  follow the volume the note says why and the controls stay live: a change is saved and takes
  effect when it can follow again.

The page shows the number the daemon holds after each change, and a refusal in the daemon's words
until the next change. Night drive's top line names `loudness on` among the stages the path says
play, beside `host EQ on` and `crossfeed on`.

**The Crossfeed tab** sets [the computer's crossfeed](eq.md#crossfeed), whichever side the page
shows, and needs the daemon to offer it (otherwise the tab says `Crossfeed is not offered here.`,
and with the computer's sound off, that there is no crossfeed to set). A
reader has no *Sound…* row. The header has the on/off switch; under it:

- **Model** and **Preset** menus (changing the model loads its default preset);
- - a picture of the level each ear gets by frequency: the level of the same ear (the ink line) and
  of the other ear (the accent line), in dB, drawn from the daemon's own curves;
- - **Level** (percent and dB, such as `37 % · −8.6 dB`), **Crossover** (Hz) and **Delay** (ms),
  each with `−` and `+`; hold a button to repeat, and one change is sent when it ends. Delay is
  greyed with `none` for Mid/Side bass and says `(own)` at the model's own lag;
- after a number is changed the preset reads `Custom` with `Edited from NAME`; and when crossfeed
  turned itself off ([the four resets](eq.md#it-turns-itself-off)) a note says why.

Every word, range and step comes from the daemon's view, so the page never offers a value the daemon
would refuse; the page shows the number the daemon holds after each change.

**The Virtual speakers tab** sets [the computer's virtual speakers](eq.md#virtual-speakers) and
needs the daemon to offer them (otherwise the tab says so). Its header has the on/off switch, and
turning them on turns crossfeed off. Under it, in order:

- a note when the speakers turned themselves off ([why](eq.md#virtual-speakers-turn-themselves-off))
  or a change was refused;
- three pictures of the chosen set, **Arrivals**, **Directions** and **Decay**, side by side in a
  wide popup and one at a time with chips below it in a narrow one (the chip you pick is
  remembered by this browser). *Arrivals* shows when the sound reaches each ear with both speakers
  playing, as bars in dB below the loudest: the direct sound, and with a room its early
  reflections and tail; a reflection within 1.5 ms of a stronger one, or of the direct sound, is
  not shown separately. *Directions* shows the two measured angles and the measurement distance.
  *Decay* shows how fast the energy dies away in three bands, with up to 100 points (fewer at low
  rates). A set with no timing data says `Not measured for this set.` in Arrivals and Decay;
- the two choices, **With room · BRIR** and **No room · HRTF**, as cards: a choice picks the set in
  use when it is of that room, else the first fetched one of it;
- the licence line (the licence's name, the credit words where it asks for them, the source page),
  the response of the four paths and the facts (angles, length, loudness change against Off);
- the **sets**: the catalogue's and your own, with a filter, **Fetch** (a running fetch says
  `Fetching...` with **Cancel**, and shows no progress count), **Use** and **Forget**;
- **Your own file**: a SOFA file, or a WAV of 4 or 14 channels, up to 32 MiB, with a name and a
  choice of room.

A fetch or an import runs on when you go to another tab or close the popup, and the tab shows it
again, or what it ended with, when you come back; only **Cancel** stops a fetch.

Every word, number and picture is the daemon's (`eq.speakers`): `timing` is `{arrivals: {left,
right: [{ms, db}], tail: {times_ms, left, right} | null}, decay: {times_ms, low, mid, high,
end_ms}}`, absent from a daemon without it.

**The Tube tab** sets [the computer's tube stage](eq.md#tube-stage) and needs the daemon to offer it
(otherwise the tab says `The tube stage is not offered here.`, and with the computer's sound off,
that there is no tube stage to set). The header has the on/off switch; under it, in order:

- a note when the stage turned itself off or could not load, and one line that says the reserve
  once: the whole chain plays that many dB lower while the stage is set up, on or off, so its peaks
  never clip and on and off compare at one level;
- **Voicing** (OTL, Hybrid, SET, Push-pull) and **Preset** (Modern OTL, Classic OTL; a rolled tube
  is still the preset, the other voicings read `Stock` at their stock knobs, `Custom` once a knob
  moved) as two menus, then **Tubes** (the three tubes the voicing offers) and **This tube**,
  a **Tube number** field (0 to 65535, shown as `1`) with **Roll a new one**: type a number and
  press `Enter` or leave the field to play that tube again; `Esc` in a field holding an edit puts
  the shown number back (otherwise it closes the popup as everywhere); a number that is not a whole
  number from 0 to 65535 is refused with that range; a roll or another front's change redraws the
  field unless an edit is in it (off, it is dimmed and still sets);
- sliders for **Amount** (with *cleaner*, *as measured* and *exaggerated* under it, and a small
  **Drive follows volume** switch), **Even/odd**, **Warmth** and **Sag**, and **Back to stock
  values** for the voicing's own knobs;
- two folds, closed at first: **Headphone load** (its summary names the headphone, the amp's output
  and the bloom in dB, the level change between the load's peak impedance and its rating) with the
  load's curve, drawn from the daemon's own response, the load presets, the amp's output
  impedance, the headphone's impedance, its resonance and its peak; and **Imperfections** (grid
  memory, heat, mismatch, drift and the noise floor, each from 0 to 100 % of what a real amp of the
  kind does).

A slider sends at most one request for each animation frame while it is dragged, the newest value
winning, and one at its end. The raw constants (sag times, grid recovery, heat time, bias offset)
stay in the command line and the state file. Every word, range and figure comes from the daemon's
view (`eq.tube`: the voicing, the choices, `values` and `ranges` by the stage's own names (each
range with its label, unit and how a value is written, from the same table the terminal and the tool
descriptions read), `bloom_db`, `curve` and `curve_db` (its vertical range), `preset_name`,
`reserve_db` (what the stage takes now, 0 until the chain holds it), `reserve_note_db` (the reserve
while it is set up, for the note) and `note`); the page shows the numbers the daemon holds after
each change.

**Scenes** is the menu's *Scenes…* row, in every theme, after *Sound…*, for whoever may change
things (a guest and a page with `[web] writes` off have no row, and the page gets no scenes at all).
A scene is the sound of the computer and of each device that was connected when it was saved, kept
under a name: the computer's EQ, loudness, crossfeed, virtual speakers and tube, and each device's
tone control and plain settings (input, phase, NOS, balance and the like). A recall puts them all
back at once. No volume, gain, mute or power is saved or recalled, and the popup says so under the
save field; a changed input can still change what you hear. The popup has no side list and no keys
of its own, and stays open when another device is shown.

The popup lists one scene a row: the name, a lamp and `On now` on the scene that is on, and the
parts as chips (`computer`, then each device by the name it has now; a device that is away is a
dashed chip, `Hall · not connected`). The lamp and `On now` come from the daemon's view alone, so
they show only once the daemon has settled which scene is on; until then a dim `reading…` shows and
no lamp is lit. A tap on the name (or `Recall`) recalls the scene, and the line under the list says
how each part fared, in the daemon's words: a part that was set in part, was left as it was (a
device that is not connected, or a part refused) or could not be set is named. A pencil renames the
scene and a bin deletes it, each asking in place in its own row (`Rename "Desk" to`, `Delete "Desk"?
The sound now playing does not change.`). *Save current as…* is a name field and *Save*; a hint
under it says what a save takes (`Saves the computer and Desk DAC. Hall is not connected and is left
out.`), and a name that is taken asks `Save over "Desk"?` in place. A recall that would play one
preset on a device and on the computer at once asks the daemon's question in the row (`Recall
anyway`); yes recalls the scene as it was saved. `Escape` closes an open question first and the
popup after it. A scene that was deleted or renamed elsewhere answers `That scene is gone.`, and the
list is read again once. The popup is the same in all five themes, drawn with each theme's own popup
look.

**PipeWire config** is the menu's *PipeWire config…* row (plain, with no state text), in every
theme, for everyone: a guest and a page with `[web] writes` off see it too, since it only shows what
the daemon read. One popup with the sink the check judges, under it `From player` (the player's
stream as PipeWire negotiated it, `44.1 kHz · S16LE · stereo`, or `not read`) and `To DAC` (what the
card is open at, `44.1 kHz · 32-bit (S32_LE) · stereo · hw:2`, or `not open`; the `rates` line keeps
the allowed range), the one-line summary, then all seven lines always listed (`rates`, `forced
rate`, `dither`, `24-bit output`, `no plug`, `stereo to stereo`, `no filter in the sink`), each with
a mark and the daemon's words, a failing line in Paper's red pencil and in the warning colour
elsewhere, then, when the path changes the sound, `What changes the sound` (see the Path row above),
and under them the limit: what the check cannot judge. The summary reads `PipeWire config lets it
through untouched`, `PipeWire config changes the sound: 2`, `PipeWire config not fully read: 1` or
`PipeWire config not read`. The popup says `config not read` also when the shown device is an amp,
the computer plays to another sink or nothing plays: the daemon then had nothing to judge, and the
popup never claims clean. It closes with a change of the shown device, since it is about that
device's path. The check judges the config from the player's stream on, reads only, and judges at
most 24 bits; it cannot see inside a player, nor past the sink's converter (ALSA `hw`, USB, the
DAC).

**Ember's effects** have three levels, chosen in the menu:

- **Smoke** (the default): live smoke behind the whole page, a small fluid simulation drawn on the
  graphics chip (WebGL2). A faint haze fills the window behind everything, denser in the margins
  beside the content column (on a narrow window or a phone, along the window's own edges, more
  lightly), and drifts slowly in every direction; it does not change with the volume.

  A cloud spreads out from the knob of a DAC, or from between the meters of an amp, wandering slowly
  in every direction and not rising in a plume, bigger and brighter as the volume or the music is
  louder. The smoke is a palette of three related cool tones (blue to violet): the haze beside the
  content mixes two of them and the knob's or the meters' cloud is the third, drawn anew each time
  the page loads and kept until it is reloaded. It greys and settles to a stop while the device is
  out of reach or the page has lost its link to svolder.
- **Glow**: a soft violet glow behind the whole page, turning slowly; it fades out at its own
  edges, not at the content column's.
- **Off**: neither; the page's background alone.

The level is remembered by this browser (in its local storage) and is changed only by you, from the
menu; the page never changes it. A browser that refuses to store anything still switches levels for
as long as the page stays open. Where nothing is remembered, the level is Smoke, or Glow when the
system asks for reduced motion (its setting is read when the page loads) or when the browser cannot
run Smoke. A level you picked is kept even then: you can pick Smoke under reduced motion and it
runs, with the notes below behaving as they do elsewhere.

**What stirs the smoke.** The pointer, or a finger on the screen, pushes it along the way it moves
(a drag also leaves a little dye, and a drag on the knob stirs it as well); the page never takes the
pointer for it, so nothing you press behaves differently. A volume step, from this page or any front
end (the knob, a key, the TUI), puffs a little smoke at the knob's dot, pushed along the dial in the
direction of the step, a bigger puff for a bigger step; a climb of many steps gives a stream rather
than one burst.

An amp's meters each give off smoke from their own place, more as the meter is louder and with a
push of their own once it is red. Scrolling the page stirs it too: the smoke already drawn moves
with the page, and the scroll adds a broad push over the visible page along the way the page moves,
stronger for a faster scroll up to a limit and gentler than a flick of the finger; a page too short
to scroll does nothing. The first reading after the page loads, a device is switched to or the link
comes back is not a step. A hidden tab runs nothing.

**The notes.** A faint music note (a quaver, a pair of quavers or a crotchet) sometimes forms in the
smoke where you have been stirring it, tilted either way, and the flow carries it off and dissolves
it. A note is carved out of the smoke, not added to it: a gap in the smoke round the note's shape.
It forms where the stir was when the page shows smoke there that is dense enough to carve; otherwise
at the nearest such spot anywhere in the window, and when there is none, no note forms. They come in
three ways, all of them at random and rare:

- *As a stir settles.* After the pointer or a finger (an ordinary stir of it, half a second of
  moving the mouse about is enough), a scroll, a volume step or a meter's peak into its red zone has
  stirred the smoke and then dies down, a note may form where it happened: about one settle in
  three. Never while the stir is still going, and never for an untouched page.
- *When a control is clicked.* A click on a button, a switch, a choice, a preset, a tone-control
  mode or a slider on the screen may form one near the click as its small puff settles: about one
  click in two. The device tabs and the effects menu in the header do not count.
- *After a big volume rise.* A volume rise of more than 10 dB over one burst of steps (a climb
  included), or one that takes the volume into the dial's red zone, forms a note more often than an
  ordinary stir: about two settles in three. A dial that has no dB counts a rise of an eighth of its
  range.

They share one gate: at least four seconds apart and never more than two showing. None form on Glow
or Off, or while the device is out of reach, and a stir still settling when the link drops, the
device goes away or the level changes forms none afterwards.

**When Smoke is not offered.** Smoke needs WebGL2 with a floating-point colour buffer. A browser
without them shows Glow in its place, keeps your choice, and greys Smoke out in the menu with the
reason as its title (`This browser cannot draw the smoke (no WebGL2)` or
`(no half-float rendering)`; `Smoke could not start here` when it failed to start). When the browser
resets its graphics while the smoke runs, the page shows Glow for the rest of its life and says so
once (`Smoke stopped: the browser's graphics were reset; showing the glow`); reload the page to try
again.

`?effects=smoke`, `?effects=glow` or `?effects=off` on the page's address sets the level for that
view alone, stores nothing and does not stop the menu from working; it is how the README's pictures
of the page are kept to Glow. An unknown value is ignored.

The glow and the smoke are centred on the knob of a DAC and on the meters of an amp, and follow them
as the page scrolls or the window changes size.

The system's reduced-motion setting is read once: it makes Glow the first default in place of Smoke,
until you pick a level. The small motions (the dial's glide, the meters' fall, the tone curve's
easing, the glow's turn, the title's loop) run whatever it says; the effects menu's Off level stills
the rest of the page, and the title's loop stops only when the Now playing card opens. It is built
for Firefox 140 and Chromium 142 or later.

**Paper** is the page's second theme: the same device drawn as a sheet of squared paper, with the
words in print, the controls written out and a few handwritten notes. Pick it from the menu's
*Theme* row or with `T`, or open the page with `?theme=paper` (`?theme=paper.light` or
`?theme=paper.dark` also chooses the paper). Its menu rows, headed *Paper*, are *Auto* (follows the
system), *Light* and *Dark*; the choice is kept in this browser, and the page opens in the paper
you chose from the first moment, with no flash of the other one. `?theme=ember` always gets Ember
back.

- **Written controls.** The volume is a ruler with a pencil needle: drag the needle, tap a place on
  the ruler, use the arrow keys on it (Page Up and Page Down ten steps, Home the bottom) or tap
  *− quieter*, *mute* and *louder +* under it. The needle stops at the volume cap. Every other
  control is a word: *an underlined word acts*. A choice's current value has a red pencil
  underline and the other values a faint dotted one; a word that opens a list (the tone mode, a
  preset, the slot to save over) shows a small list of options; a slider is a printed scale you
  drag or move with the arrows. The EQ's curve has a round point for each band to drag, and a table
  of every band's frequency, gain and Q with a *−* and a *+* to tap. Saving over a slot on the
  device, and deleting a preset, ask a question in the page's own words first; the safe answer,
  *keep*, is the one with the focus.
- **Notes.** The short lines in blue handwriting say what the numbers mean: what the EQ is doing,
  the sample rates along the signal path (*rate matches all the way*, or the rates with an arrow
  between them), the track's time and album, the firmware, the link, an amp's power readings, and
  the last change. At most one note is red, the most urgent: the device is out of reach or
  faulted, then a volume risk or cap, then the EQ's clipping peak, a path that changes the sound,
  the passphrase note. The last change reads like *last change: −23.5 dB to −20 dB, 14:32*, and
  adds *from this phone* or *from this browser* only for a change this page asked for in the last
  three seconds. Several fields changed together tell one. On a wide screen the notes sit in a band
  under the columns. The EQ's note and the red note each have an arrow to their section, and when
  both are about the tone only the red note's arrow is drawn; the red note is also circled. The
  volume is above both columns, so a red note about it has its arrow go along the gap under them
  and up the sheet's margin on the needle's side, then in to the written volume, clear of the tone
  section and the controls. On a phone each note follows its section.
- **The device.** Near the foot, *Device settings…* is a written word that opens the device's page
  in the Devices popup: the facts, *All readings* and Identify are there. A guest, or a page with
  writes off, reads *Devices…* and gets the page read-only.
- **A guest, or a page with writes off,** sees the same words with no underline (but *Devices…*,
  which opens the read-only page), and a tap says *Sign in to change this*.
- **A lost connection** reads *Reconnecting to svolder…* under the name and fades the sheet; a
  device out of reach is a red note with *try now*.

Paper has no effects, no visualizer and no Arrange mode; it ignores the page's effects setting.
See [Paper](../design/web-paper.md).

**Signal** is the page's third theme: the sound's way from the player to the ears drawn as one line,
on a dark ground. Pick it from the menu's *Theme* row or with `T`, or open the page with
`?theme=signal`. It is dark only. Its menu has *Add to the chain…* and a *Palette* row, with four
palettes: *Blueprint* (the default, first in the menu), *Warm amber*, *Phosphor* and *Oxblood and
brass*. A palette recolours the whole theme, the popups included; the player stays green, the
computer yellow and the device in the palette's own colour, and the computer's level meters keep
their warm glow. This browser keeps the choice: someone who never picked a palette gets Blueprint,
including a browser that had been showing Warm amber by default, and a palette picked on purpose
(Warm amber too) stays. The browser's address bar takes Blueprint's dark blue, and the theme's card
in the theme picker is drawn in Blueprint.

Signal's popups (Devices, Sound, Help and the questions) are drawn as part of the same schematic: the
title is a tab on the box's top edge, dotted wires lead in and out, the side list and the Sound tabs
are hops on a wire with the one chosen boxed and lit, and a device's readings are terminals on a
bus with a numeral over a small graph. On a phone the popup fills the screen and the wire comes in
at the top left.

- **The line.** Left to right: the player (green), the computer (yellow), the device svolder shows
  (amber), then whatever comes after it. A solid dot is something svolder reads, with its live facts
  under the name; a plain ring with italic words is a hop you declared (with `svolder hops` or the
  menu's *Add to the chain…*), because svolder cannot see an analogue signal. After the DAC the line
  runs
  on thinner and slower. Moving dots show the sound flowing while the player plays; they stop when
  it pauses, while the page is hidden and always under reduced motion. A stretch that the computer's
  EQ changes is yellow. The DAC says `arrives as sent` when it reads the rate the computer sends,
  else `changes the sound`. While the DAC's rate is not read it says neither.
- **Choosing a hop.** Click or tap it, or use Left and Right (Home and End go to the ends) with the
  line focused. The chosen hop is boxed and what it offers opens underneath. The shown device is
  chosen when the page loads. The DAC opens the large volume with *−*, Mute and *+* (hold *−* or *+*
  to keep stepping; muted reads *−∞ dB*) and the tone curve with a point to drag for each band (on a
  touch screen a two-finger pinch on the curve sets a band's Q, the wheel does it with a mouse). The
  input, mode and presets are in the shelf below (the mode is under the curve on a phone). A linked
  Forkbeard amp opens its power, meters and faults, with *Unlink*; its controls write to the amp,
  never to the DAC, and the DAC's volume stays in the DAC's label. A declared hop opens its name and
  note with *Edit*, *Move earlier*, *Move later* and *Remove*, which asks once. The player opens Now
  playing with its transport and the path in words, and the track's cover to the right of them (a
  fifth of the area wide, 200 to 300 px, above the title on a phone; a track with no cover leaves
  no box); the computer opens its sink, rate, volume, mute, the computer EQ and the preset applied,
  read only.
- **Level meters.** The computer's area also shows two needle dials, left and right, of what the
  computer plays (from 720 px wide the
  dials sit beside the volume, above the curve, which has its own row; on a phone they come after the volume).
  Each reads in VU under its dial and has a lamp that lights when that channel reaches full scale
  and stays lit for 1.2 seconds. 0 VU is a level of -18 dBFS by default; *−*, *+* and *Reset*
  under the dials move it from -30 to -6 dBFS (*Reset* shows only when it is not -18). The needle
  follows the RMS level with the swing of a VU meter (about 0.3 seconds to settle). A tap on a dial
  face, or Enter or Space on it, turns the glow through subtle, warm backlight and filament (the
  default). *Meters | Spectrum* in the corner swaps the dials for a line of the music's spectrum.
  The glow, the view and the reference are kept in this browser. The level is read at the sound
  card's monitor, so it follows the computer's volume and mute only where the sink's monitor does
  and shows what the computer EQ's chain adds. Nothing is captured while the section is not on
  the page or the tab is hidden; with no capture possible the dials rest and say why.
- **Add to the chain….** A row of the menu, while a device is shown. It opens the sheet *After the*
  (device): Amp, Headphones, Speakers or Other, a name and an optional note. A Forkbeard amp the
  daemon lists that is not yet linked comes first as *name (connected)*, which links it. When you
  use an AutoEq preset on the computer and no headphones hop is declared, the line ends with a ring
  named after the preset, *from your AutoEq preset*, for as long as it is applied; it is never
  saved.
- **Below the first screen.** In two columns from 900 px wide (one below that; the band table needs
  the width): the band table with the input under it, beside the mode, the presets and the controls
  (and a Loki Max's slots and settings), then the device's facts across the full width. While
  Loudness is on, its chip carries a round *−* and *+* and the strength under its name; hold either,
  or a band's *−* or *+*, to keep stepping. *Save as*, *Rename* and *Delete* each ask in place; the
  facts start folded (the choice is kept in this browser). Once the line has scrolled out of view a
  slim bar pins at the top with the same hops, the chosen one ringed and the device's volume beside
  its name; a tap on it chooses a hop and goes back to the top. The Now playing bar stays at the
  bottom except while the player is chosen. On a window taller than 1100 px the page stops growing
  and its parts stay together as one block, centred in the window, with no gap growing between them.
- **A phone.** The line is a strip across the top with the chosen hop in the middle; swipe it or tap
  a neighbour to choose. The strip stays at the top as the page scrolls, and so does the menu
  button. The shelf opens with the input and the presets, then the band table.
- **Trouble.** A device out of reach dashes the line into a hollow ring (red for a lost link, amber
  while it waits or rests), stills what follows, and shows a card with *Try now* and the seconds to
  the next try; the last heard volume and curve stay in view, dimmed. A lost connection to svolder
  reads *Reconnecting to svolder…* and greys the page. A guest, or a page with writes off, sees
  every control drawn but inert, and a tap says why. The browser's tab reads the device and the
  state, for example *Bifrost 3 · connected — svolder*.

Signal has no effects and no Arrange mode, and no visualizer beyond the computer's Spectrum line. See [Signal](../design/web-signal.md).

**Night drive** is the page's fourth theme: the music drawn as an outrun road at dusk. Pick it from
the menu's *Theme* row or with `T`, or open the page with `?theme=nightdrive`. It is dark only, and it
draws on canvases, so it follows the music only when svolderd can capture the computer's audio (the
`analysis` feed; the same capture the visualizer uses).

- **The scene.** A striped sun on the horizon, mountains along it that are the live spectrum (20 Hz
  at the left edge, 20 kHz at the right), and a floor of lit cells rolling toward you, one row of the
  music at each step. The louder the music is against the loudest of the last minute, the warmer and
  brighter the night; at a sustained peak embers rise from the floor and the road dries, in the quiet
  it turns wet and hazy, a drop sends a flare through the sun and one wave down the floor. After a
  long loud bass the sun throws rays; a sharp rise in the highs sends a shooting star, and held
  highs a shower of them. These are rare by design, and the same music gives the same events on any
  screen.
- **The top line, the volume and the EQ line** are over the scene: the device, its input and rate
  (and `not connected` beside its name when the link is down), what the computer does to the sound
  (`host EQ on · changes the sound`, in amber) at the right, the volume as a large neon number (`−∞ dB`
  when muted) and, under it, the tone control's state (`EQ`, the preset, the gains, or `LOUDNESS` or
  `FLAT`). After 15 seconds with no input they fade out; a move, a key, a touch or the wheel brings
  them back at once, a volume changed elsewhere shows for 5 seconds, and trouble keeps them (or brings
  them back). The mouse cursor hides over the scene after 2 seconds still.
- **The dash** along the bottom: `−` `MUTE` `+` (hold one and it repeats), `EQ` (lit while the EQ of
  the side shown is on: a press turns it off, a press on the dark key turns it on; on the computer
  side it is the computer's EQ, on the device's side the tone mode goes between Flat and EQ, and
  Loudness counts as off; a device with no Flat and EQ has no key), the input as chips (a
  list when there are more than three), the cover and the track with its progress bar, previous,
  play or pause and next, and `DEVICE ▴`. An amp has its power key and gauges where the input would
  be. Space plays and pauses the computer's player, as in every theme. The mouse wheel over the big
  volume number steps the volume (up is louder) and `↑` `↓` do too, when no control has the keyboard
  focus and no sheet or question is open; a held arrow repeats like a held `+`, and a step is the
  device's own, or 1 % on the computer. The arrows are a writer's: for a guest they do nothing. The
  wheel anywhere else on the scene still sets the Q. On a desktop and on a phone held sideways the
  dash fades to a fifth with the HUD, and the first tap on a faded dash only wakes it and presses
  nothing; a key held on it, a list open on it, the keyboard focus on it and a mouse resting over it
  keep it up. On a phone held upright the dash is a translucent two-row panel over the foot of the
  scene that never fades and leaves the scene about nine tenths of the height. On a phone the switch
  is one small pill in the top left corner, across from the menu button: `DAC │ PC` (`AMP │ PC` for
  an amp), the side shown lit; a desktop keeps two keys left of the menu button.
- **Tuning on the mountains.** Move the pointer over the mountains and they turn into the tone
  curve with a bubble for each band: drag a bubble for its frequency and gain, drag the diamond at
  either end of the lit bell for its width (Q), scroll the wheel for the Q of the nearest band, or
  pinch two fingers. A touch only counts inside the band the curve is drawn in (+12 dB to -12 dB and a fingertip beyond); above or below it, it is a touch on the scene. They turn back about a second and a half after you let go. A guest never sees the curve (a tap on the
  mountains says why it does nothing); a page with writes off and a device with no bands only see it.
- **The sheet.** `DEVICE ▴`, or *Device…* in the menu, opens everything else about the device on a
  neon sheet: the mode (Loudness with its `−` and `+` under its name), the input, the band table
  (typed values, a step a tap), the presets (Save as, Rename and Delete ask in place), a Loki Max's
  slots, the controls, an amp's meters (their needles move as the readings arrive) and, folded, the device's facts. Close it with ✕, Escape or a
  tap on the scene. On a phone held upright it slides up from the dash; held sideways it comes in from
  the right.
- **Motion** is the theme's menu setting: *Full* draws at the screen's rate; *Calm* about ten a
  second, with the road and the sky's events stopped; *Still* about one a second. It starts on
  Full, also on a system set for reduced motion. While the music is silent or the player is not
  playing, a phone draws at most 30 a second. Choosing Full lifts a phone's 30 a second cap at once and the
  scene steps down within about a second if the phone cannot keep up.
- **A slow phone.** The scene watches what it costs. If drawing is slow it gives up the wet road
  first, then draws at a lower density, then at most 30 a second, and brings them back in the other
  order once it has been comfortable for 10 seconds. A phone starts at 30 a second, comes up to at
  most 60, and a canvas never has more than 2.5 million pixels.
- **Trouble.** A device out of reach turns the scene grey and still and puts a card in the middle
  with *Try now* and the seconds to the next try. A lost connection to svolder greys the page and says
  *Reconnecting to svolder…*. With no music analysis the mountains take the shape of the tone curve
  and the line says why. A guest sees every control drawn, inert, and a tap says why. See
  [Night drive](../design/web-nightdrive.md).

**Night drive's readout.**

On a slow phone, Night drive can show what it costs. Add `nd-debug` to the address, for example
`?theme=nightdrive&nd-debug`, and a small box under the device line reads, twice a second: the draws a
second (measured, not asked for) and the pace asked, the mean and 95th-percentile draw time of the
last 60 draws, the canvas size in device pixels and the density the screen has and the one it is
drawn at, how far it has stepped down and whether the wet road is allowed, the Motion level, the long
tasks of the last 10 seconds (`n/a` where the browser has none), what the music reaches in the sky
and what the mood hears of it, and the switches in force.

Name layers after it, separated by commas, to turn them off one at a time and find the cost:
`?theme=nightdrive&nd-debug=noglow,nofloor`. The names are `noglow` (the glow of the sun, the
mountains and the bubbles, and the page's CSS shadows), `nofloor` (the road's heat grid), `nosky`
(the sky, the sun and the stars), `noridge` (the mountains), `nodash` (the dash along the bottom),
`nohud` (the top line, the volume and the EQ line), `nooverlay` (the tone overlay), `nomood` (the
night, the sun, the heat and the road's speed stay as they were, with no flare and no wave), `nowet`
(the wet road), `noembers` (the embers), `nohaze` (the haze over the far floor) and `dpr1` (one
backing pixel per CSS pixel). A word that is not a name is listed as unknown. The parameter goes in
the query, not after a `#`, which the page drops at once; a step to another device drops it from the
address, and the box stays until the page is reloaded. Signing in with a link also drops the query
(the sign-in page goes on to `./`), so open the link once, then the address with the query.

**Void Garden** is the page's fifth theme: a night garden that grows with the music (`?theme=voidgarden`;
dark only, and it needs WebGPU or WebGL2). Its controls stay out of the scene's way:

- **It flashes with the music.** Void Garden is a party screen: on Full every peak, drop and eruption
  flashes at the music's rate, with no limit on how often (the other themes keep their gentler rule).
  *Calm* has no flashes and gentle motion, *Still* is still. The page starts on Full, also when the system asks
  for reduced motion: a visualizer moves, and this setting is where you say how much.
- **It stands out against black.** The lights stay as they are and what lies below them goes dark, with every
  colour and detail kept. In an intro and a break the picture keeps one colour; the drop brings the others back.
- **Two corners.** On a desktop the bottom left holds the device's chip and `This computer`, the
  volume `−` figure `+`, mute and the input as one chip that opens a list; the bottom right holds the
  cover and track, previous, play or pause, next and, in amber, the three explore keys. *Device
  controls…* is the first row of the menu.
- **The sphere's life.** The sphere starts as a seed and grows, and then, on the music's own moments and not
  on a clock, it may split into two to five orbiting children that fuse again, dissolve into motes and
  gather, shrink and grow anew, or become another form. Each song has its own habits: one never splits,
  another dissolves on every drop. Its wires are drawn in the cover's two colours (the bass warm, the highs
  cool) over a darker body.
- **The scope.** The oscilloscope round the sphere draws the sound itself, from a window of the played
  samples (a guest is not sent them, nor does an older daemon send them: the scope is then a flat line or
  ring that breathes with the level). It
  moves between places by section: above, a ring, a stereo figure, an arc under, or the sides. It
  stands still on a steady tone from about 48 Hz up (it looks for a crossing in the first half of a
  43 ms window and draws the half after it), so
  the bass and the kick lock; under that it free-runs.
- **Explore.** *New look* (`S`) keeps the place and draws it anew, in another sky, other colours and other
  shapes, *Next scene* (`N`) goes somewhere else and *Effect* (`E`) is one of the scene's effects. Each shows a two-line tooltip on hover or
  keyboard focus. A new track starts its own set, and a seed always draws the same world. Each page load, and
  each turn of a song, opens on another scene of the song's set: a land, a sky and a weather this browser has not
  shown lately. *Effect* flashes only on Full. `?` lists the keys.
- **It fades.** With no pointer move, key or tap for 3 seconds (4 on a phone) the corners, the menu
  button and the audio panel fade to nothing over about 0.6 s; any input brings them back, and the
  press or tap that wakes them does nothing else. Keyboard focus in the corners, a held key and a
  mouse resting on them keep them. The menu's *Pin features panel* keeps the panel on.
- **The mouse.** On the scene itself (not on the corners, the panel or a menu) the camera leans toward
  the mouse as it moves. Press and drag to swing the camera round the sphere, up to 40 degrees to
  either side and 15 up or down; let go and it springs back in about a second. A quick click, with
  no drag, lets a flood of light into the whole scene for about a second and a half. On Calm
  the lean is gentler, the swing has half the range and a click is a soft glow; on Still there is
  no swing and no flood. On a phone one finger drags the same way; a tap only wakes the corners. The
  mouse pointer is hidden over the scene while the corners are faded and comes back with them.
- **The track in the world.** Small pieces of the scenery show what the music is doing, each placed
  ahead of the flight and carried past it, a few at a time and at the music's moments: lights on
  the river on the beat, fireflies that gather when the hits come thick, the bar number cut into the
  ground, two beacons on the banks that rise and fall as the left and right levels (the peak left
  hanging as a light), the key as a constellation, the section, bar and tempo in tiny type along
  the horizon, and for a few bars of a build or a drop a thin ribbon of light that follows the
  loudness and fades. They go with the effects when the scene has to give up detail.
- **Genre.** When the player gives the track's genre, it shows as a faint mist that drifts apart once
  a track, and the TUI's Now playing row names it after the title and artist.
- **Lenses.** For a few bars at a time, then a rest, the picture is seen through one to three of thirty-four styles
  (Ikeda, thermal, dither, type, kaleidoscope, mirror, split, CRT, sort, slit-scan, posterize, toon,
  halftone, fisheye, shatter, trails, liquid, melt, ascii, tear, voronoi, neon, infrared, tunnel, echo, mosaic,
  ripple, emboss, duotone, swirl, colour split, datamosh, VHS, prism) cut to one of nineteen shapes (a ring or a
  sphere round the sphere, a circle, triangle, hexagon, band, the side strips, the whole frame, a spiral, a
  diagonal, concentric rings or a letterbox, and the soft forms below). A full-frame lens lasts one bar. A
  noisy, dense track calls up Ikeda often and a drop may make it the harsh black-and-white kind, half
  see-through; a quiet track gets the soft styles. None on Calm, when muted or paused. The two text lenses take turns and
  never come twice running in a track: *type* sets the track's title and then its artist as large words over the dimmed
  picture, a snare cuts to the next group of words and a drop turns the layout (it takes the whole frame, and is never
  the accent lens); *ascii* draws the picture as a grid of small characters, heavier where it is brighter. Colour split pulls
  red, green and blue apart, datamosh holds blocks still on kicks while the rest smears, VHS wobbles and rolls
  a band, and prism makes three to six copies with rainbow edges. The mosaic is laid in small tiles: a snare turns them over in a wave,
  a kick lifts a few, and they split into finer ones as the music gets denser. Voronoi is a stained-glass window of irregular panes that
  are never still: they swing on at each bar, a kick lights single ones from behind, a snare sends light through them, and more and smaller
  ones open as the music gets denser. At most every two minutes the album cover may
  show inside the moving lens instead of the scene, as a duotone, a halftone, tiles that shuffle on the beat or a
  turning kaleidoscope, or tint the whole picture with its colours, or lie reflected in the ground and the tunnel walls
  (it is skipped for a track with no cover). The soft lens forms are one outline that morphs from one form to
  the next on the beat, over one to two bars, and never the same form twice running, nor on two lenses at once: the flower
  (three to twelve petals), a blob, an ink blot that grows on the kick, a two-tipped leaf that wobbles with the bass, cracked-glass
  shards, drifting smoke and an N-armed star. The kaleidoscope folds one to six axes, chosen at each new section and eased
  over a beat, and it and the mirror are picked mostly where the scene has terrain or a complex background, rarely on the
  flat colour blends of the sky and space.
- **Atmospheres.** About two land scenes in five carry one, and now and then one rolls in at a
  section change: a *storm* (low clouds over an open strip of light, rain, lightning on loud hits),
  *snow* that lies on the ground, *ash* with drifting embers and a fire beyond the hills, a *neon
  rain* night (lamps mirrored in the pools), a *sandstorm* (dust that thins and thickens, heat
  shimmer), *noir* (black and white keeping one of the scene's colours, with grain; rare) and
  *blacklight* (a dark room where things glow in the scene's colours; rare). They take their
  colours from the scene, and none comes back within ten scenes. Calm slows the weather and Still
  holds it in the air.
- **The centre.** About half the sections keep the sphere's forms; the others show one of three pieces: the live waveform as a ribbon in the air with its history trailing away, a body
  of glass strips with the spectrum in it that dances to the drums (it bends, twists, splits, turns over, and stands as one, a pair, a row or a ring to fly through) and, on worlds with land, the
  land itself rising and falling in rings by frequency band. The swap happens behind a flash on a downbeat.
- **The worlds, filled.** Sky, space, underwater, tunnel, grid and data change their surface along the flight, with
  a short blend, and place set pieces and life of their own that react to the music. Tunnel: rings, hex, veins,
  data, carved stone, metal vents, geode, an LED spectrum wall, ice, a glass tube and a liquid tube;
  arches of blocks, loudspeakers in the walls, light tubes across the roof, fans and turning rings; rows of lamps, jets of smoke and sparks; every kick runs
  through all of it away from you and every snare climbs the walls; going in flies into a
  mouth in a hillside. Grid: hex, polar and scanline lattices; a folding canyon, a room of planes, wire pyramids,
  arches and mountains. Data: land shaded in text, a hex dump, circuit traces; a terminal room, floating windows,
  bridges of text, a server tower. Sky: a cloud canyon, a night sea, a low sun; floating islands, cloud pillars, a
  far storm, halos and rays. Space: four nebula moods; planets, an asteroid belt, a station, a ringed plane;
  comets and stars stretching into lines on a drop. Underwater: sand, rock, coral, ice, the abyss and a view cut at
  the waterline; reef arches, sunken pillars, vents; fish schools and manta shadows. Mirror: side to side, four
  ways and a turning kaleidoscope. On a phone the surfaces stay and the costly extras go with the effects.
- **Thirteen places.** Beside the worlds a track's set has eight drawn lands (stone arches over black water, a
  sea of cloud, a stone organ, a giant record, frozen waves, a whirlpool, stair falls and a giant garden) and five
  drawn scenes (an endless library, the inside of a great lute, a cave of light, a clock tower and a sea seen from
  inside). Each has several builds and the music picks them. They play the song: its kicks and snares move the
  place, a build draws it together and the drop lets it go. A drop's figures change every 4 beats in loud music
  and every 8 in calm music (twice as long on Calm), and the music picks the next one: many hats bring the one with
  many small parts, a heavy kick alone the big slow one, a rising melody the one that climbs.
- **Light on the beat.** In every song with a beat, bars, frames and panels of light stand in the scene for a while
  and flash on the kick and the snare: in drops, through builds and in parts of a groove.
- **A song builds its scene.** A new part of a song puts one more thing on top: arches for the bass, columns for the
  snare, stones for the bar, a melody drawn across the sky and others, five at the most, and it stays. The browser
  keeps where a song's parts are, so at its next play they come on the first beat. On Calm they are quieter and on
  Still there are none.
- **One rhythm.** Now and then, for 16 to 32 bars, everything in the picture plays one short loop of the song's
  drums. A song without a steady loop never has it.
- **The ball of mirrors and the wheel of drops.** A build may bring one large ball of mirrors: they play the bar row by
  row, fly off as the song climbs, and the drop snaps them home with a flash. Other drops get a wheel of glass drops
  round the centre piece: it waits drawn in, bursts open on the beat and stays for the groove after. Now and then it takes a groove without a drop. Each of its rings
  plays one voice of the song, so it needs a song with a steady loop. The two are never there together. On Calm they
  are quieter and on Still there are none.
- **The big shows.** A scene has one at most of these: a city's ground that folds up through a build, a fall into
  the picture itself, ink that carries one scene into the next, the city's lights that become the album cover, and
  the cover as a land of glass. The city at night is in some visits of the ground, the mirror world and the sky
  world, and can come into the stone organ and the giant record.
- **What comes into a place.** When the song calls for it, a drawn place takes in beams of light, towers, a fire,
  a weather, lanterns, birds or black and white.
- **Veils and flash patterns.** One veil at a time, held for a section, about one section in three: film grain,
  warm light leaks, scanlines, dirt on the lens or coloured corners. New full-page hits: blinders alternating left and
  right, a strobe run that speeds up before a drop (4, 8, then 16 flashes a bar), a ring of light from the centre
  piece, a bar of light sweeping across, a camera flash that fades over a held frame, a crash zoom onto the
  centre piece and a barrel roll. A *rise* moment climbs out of the world to show everything below. Calm halves
  these and takes the jerky ones away, and Still shows none.
- **The land.** Each world takes one of ten land types (plain, dunes, terraces, canyon, ice shelves,
  floating islands, blocks, wireframe, contour lines, a field of glyphs), and the song's sections slowly
  morph it (ridges, flooding, steps, a shift); the cliffs take a new colour of the palette each section.
- **Camera shots.** Skim, aerial (up to 60 units), orbit, dolly, roll, track, crane, spiral, handheld,
  chase, dutch, race (low and fast along the line, speeding up on a drop) and slalom (weaving from side
  to side), each chosen from the song, the section and the loudness, never on a clock; a peak shakes the
  frame. The lens follows the part: wide (90 to 110 degrees) on a drop, a telephoto (25 to 35) on a
  break, a small breathe on a strong beat and now and then a dolly zoom (the background stretches while
  the sphere holds). The flight glides while no beat plays, cruises with one and rushes for some bars when
  the song does; in a rush it may turn over, and where it flies through something the view may roll slowly once
  round. Cuts (a whip, a top-down view, a punch-in) and the shake are for Full only; a drag
  swings the camera over a shot. Inside a tunnel the camera roams the tube and looks down it. The
  sphere is away for about half of the sections (except while the wheel of drops goes round it), off centre in some and small and far in others, and
  always whole in the frame or out of it.
- **The river's light.** One of four patterns for each section (chase, strobe, spread, ripples), the
  colour following the kick, the snare or the hats. No strobe on Calm and half strength.
- **Objects.** At the music's moments one to three at a time appear from a set of forty-three kinds in six groups:
  sky (moon, planet, stars, black hole, comet, asteroids, ringed giant, station, meteors, eclipse, eclipse to black
  hole), fire (fire, smoke, embers, fireworks, fountains, geysers, torches), flyers (lanterns, flock, kites,
  jellyfish, drones, fireflies, mantas, paper planes, balloons), art (Lissajous, mobile, sculpture, gyroscope,
  monolith, polyhedra, dancers, speakers), light show (lasers, searchlights, mirror ball, LED wall) and film
  (a bike that overtakes you, a tower of scrolling code, a retro car, floating TV sets). Each song favours two or
  three kinds, each world favours its own groups, and a kind rests 26 s before it returns. The names `obj:` takes are
  the kinds' ids: `moon`, `planet`, `stars`, `blackhole`, `comet`, `fire`, `smoke`, `embers`, `lanterns`, `flock`,
  `kites`, `jellyfish`, `lissajous`, `mobile`, `sculpture`, `bike`, `tower`, `asteroids`, `ringed`, `station`,
  `meteors`, `eclipse`, `eclipsehole`, `fireworks`, `fountains`, `geysers`, `torches`, `drones`, `fireflies`,
  `mantas`, `paperplanes`, `balloons`, `gyroscope`, `monolith`, `polyhedra`, `dancers`, `speakers`, `car`, `tvs`,
  `lasers`, `searchlights`, `mirrorball`, `ledwall`. The objects go after the backdrop when the scene has to give up detail.
- **The light rig.** On a downbeat, every few bars (more often in a drop, never in a break), one cue
  turns the sky's hue, swings the sun, turns the fog or steps the palette of the whole scene, quickly
  and then it holds. Calm gives half the swing; Still holds the light at rest.
- **Audio features panel.** Ten features, each with a 24-segment bar and its peak hold, a three-digit
  figure and 18 seconds of history with marks at -15, -10 and -5 s, then the over and link lamps, the
  rate, the seed and Q. It takes its colours from the scene's palette; *Audio panel* in the menu
  keeps its Panel, Spread and Off.
- **On a phone.** The features chip and one capsule (volume, play, `⋯`) fade after 4 seconds. The chip
  opens the panel at the top, left of the menu button, with 9 seconds of history; the chip or a tap on
  the panel closes it. `⋯` opens a sheet: the device, the computer and the input; the cover and the
  whole title; previous, play, next and mute; the three explore actions. A swipe down or a tap above
  closes it. Every target is 44 px.
- **Keys.** `↑` and `↓` step the volume (a held key repeats), `A` cycles the audio panel (Panel,
  Spread, Off), `S`, `N` and `E` are the explore keys; `T` opens the picker, `?` lists them all and
  Space plays and pauses. On the phone's sheet `Esc` closes it.
- **The menu.** *Device controls…* opens the device's full controls (and the computer's, with the
  `Device | This computer` switch). *Motion* is Full, Calm or Still (Full until you pick,
  whatever the system's reduced-motion setting says). *Audio panel* is Panel, Spread or Off. *Pin features panel* keeps the
  panel from fading. *Detail* is Auto, High or Low. *Renderer* is Auto, WebGPU or WebGL2. *Slow start*,
  under Motion, is off by default; on, it gives a calmer first 20 minutes of music. Each is kept
  in the browser, and where the browser keeps nothing it stands until the page is closed.
- **Smooth 30 or 60.** The scene aims at a smooth 60 frames a second on a desktop and at an even
  30 on a phone or on a screen that cannot show 60, and gives up picture to hold it: first the far
  picture's detail and its resolution, then the particles, then the effects, and the sphere and
  the whole frame's resolution last. When the GPU can do 30 at full detail it stays at full detail
  at 30; 60 is tried again every few minutes and given up at once each time the GPU cannot hold it.
  Beside other work on the computer it gives picture up only where that makes the frames come
  sooner, and when the work ends the picture comes back, mostly within half a minute, and 60 is tried again.
  Where it settled is remembered for that browser, that GPU and that window size, so a new GPU or a
  differently sized window reads again. *Detail* High holds the top, Low holds the lowest step,
  and Auto is all of this.
- **Renderer.** On a browser's first visit with *Auto*, the scene measures WebGPU and WebGL2 for a
  moment behind a black frame and keeps the faster for that browser, its version, the GPU and the
  screen's size (an update, another GPU or another size measures again). Choosing WebGPU or
  WebGL2 instead keeps that one; a change applies when the page is loaded again. Where neither is
  available the page shows a still of the valley and says `This theme needs WebGPU or WebGL2`;
  the controls still work.
- **The audio panel and the HUD.** Besides the panel the scene shows readings that come in at the
  music's moments (a new section, a new track, the path starting to change the sound, a new
  rate): the computer's output, EQ, crossfeed and loudness, the signal path (amber when it changes
  the sound), the DAC's volume, input, rate and link, and an amp's power, tone and meters. A reading
  a device does not report is left out. A mute frosts the scene and a changed path thickens its fog;
  nothing here is limited in how often it flashes.
- **Address parameters.** `?vg-gpu=webgl2` (or `webgpu`) asks for one renderer for that visit.
  `?vg-debug` shows a readout whose first line names the renderer (`WebGPU · amd`, `WebGL2 · no
  adapter`, `WebGL2 · not a secure context`, `WebGL2 · chosen`), and
  `?vg-debug=nosky,noland,noriver,noflora,nobeacons,nohero,noparticles,nomarks,noobjects,nopost,nodash,nohud,nopanel`
  also turns the named layers or parts off, to find on a phone what costs the most. A word that is
  not a name is listed as unknown. `?vg-debug=fps` shows one short line in the top left corner instead
  of the readout: the frames a second, what a frame costs (the graphics card's time where the browser
  tells it, else the draw's), how many of the quality steps are given up and the size drawn (`58 fps ·
  gpu 9.1 ms · step 3/41 · 2560×1440`). With **Detail** on High or Low it says so: High keeps the
  whole picture and gives some of it up only when the page falls under 30 frames a second, Low stays at the
  lowest level. The line ends with what is on the picture now (`whirlpool · light bars · storm`); it joins with other words (`?vg-debug=fps,land:pipes`). More words keep one thing on for looking: `scope-ring` (also
  `scope-above`, `scope-stereo`, `scope-under`, `scope-sides`) the scope's place; `lens:<style>`,
  `shape:<shape>` (the names above) and `pure:1` a lens and its shape, `pure:1` the harsh Ikeda, `formmorph:1` the soft forms morphing on the frame's time (for a still); `bands:<form>` (`thin`, `pair`, `sweep`, `beat`, with `-turn` after it for one that turns from a column into a bar) the barcode accent's side bands held on;
  `shot:<name>` (`shot:plain` for none; `shot:race`, `shot:slalom`) and `cut:1` the camera; `river:<pattern>`; `obj:<name>` an
  object, drawn nearer than usual; `land:<type>` (`plain`, `dunes`, `terraces`, `canyon`, `ice`,
  `islands`, `wire`, `contour`, `blocks`, `glyph`, `crater`, `crystal`, `coral`, `lava`, `salt`, `city`,
  `voxel`, `ribbon`), `ground:<form>` (`follow`, `offset`, `away`, `plains`, `open`, `lake`), `morph:1` and
  `ripple:<seconds>` (the kick's light band held that long after a kick, 0 to 3, so a still shows it) the land; `light:sky`, `light:sun`,
  `light:fog`, `light:palette` or `light:off` the light rig; `light:laser`, `light:blackout`, `light:chase` and
  `light:sweep` the newer cues. The words added with the live VJ: `vj:off` (the VJ rests), `part:<part>` (`build`,
  `drop`, `groove`, `break`, `newtrack`), `moment:<name>` (`bullet`, `stutter`, `rewind`, `planet`, `shatter`,
  `screens`, `inverse`, `blackout`, `wire`, `drift`, `rise`), `hit:<name>` (`white`, `black`, `plug`, `negative`,
  `strobe`, `tear`, `freeze`, `blinders`, `strobe-run`, `ring-burst`, `sweep`, `camflash`, `crash`, `roll`),
  `warp:<name>` (`streaks`, `portal`, `fold`, `flash`, `drift`, `dip`), `journey:<kind>` (`climb`,
  `climb-further`, `dive`, `approach`, `dissolve`, `flip`, `glyph-rise`), `world:<kind>` (`ground`, `sky`, `space`,
  `underwater`, `tunnel`, `grid`, `mirror`, `data`), `title` (the track's name in the world, once) and `memory:off`
  (nothing remembered or saved). Each page load, and each turn of a song, opens on a scene picked for it; the readout
  names it (`visit 48213`, or `visit 312.2` later in a song), and `visit:<that number>` opens the song on the same one
  again. A forced moment, hit, warp or journey fires on the next downbeat and again two
  bars after it ends, and Still holds it. Words for the content: `sky:<mood>` (`dusk`, `golden-hour`, `night`,
  `storm`, `dawn`, `overcast`, `aurora`, `eclipse`, `nebula`, `neon-haze`, `double-sun`, `blood-moon`),
  `program:<name>` (a palette program, dashes for spaces), `flora:<plant>`, `water:<kind>`, `grid:<style>`
  (`square`, `diamond`, `triangle`, `nodes`), `grid:<scheme>` (`split`, `duo`, `run`, `patch`, `glow`, `pale`,
  `single`, `synthwave`), `horizon:<name>` (`sun`, `planet`, `mountains`, `none`), `underwater:<mood>` (`layers`, `shafts`, `bloom`,
  `milk`, `ink`, `lagoon`), `tunnel:<style>` (`rings`, `hex`, `veins`, `data`), `data:<style>` (`rain`, `ledger`,
  `static`), `lenses:<1 to 3>`,
  `atmo:<name>` (`storm`, `snow`, `ash`, `neonrain`, `noir`, `blacklight`, `sandstorm`) or `atmo:none` (an
  atmosphere over every world, or none), `centre:<name>` (`sphere`, `ribbon`, `monolith`, `landbars`),
  `veil:<name>` (`grain`, `leaks`, `scanlines`, `dirt`, `corners`) or `veil:none`, `cover-lens:<effect>`
  (`duotone`, `halftone`, `tiles`, `tint`, `kaleido`, `reflect`: the album cover in the lens, over the picture or in the ground), the lenses `lens:colorsplit`, `lens:datamosh`,
  `lens:vhs` and `lens:prism`, and the fill of the other worlds: `<world>:<surface>` keeps one surface on
  (`tunnel:` `rings`, `hex`, `veins`, `data`, `carved`, `vents`, `geode`, `led`, `ice`, `glass`, `liquid`;
  `grid:` also `hex`, `polar`, `scanline`; `data:` also `ascii`, `hexdump`, `circuits`; `sky:` `cloudsea`,
  `cloudcanyon`, `nightsea`, `lowsun`; `space:` `veil`, `ember`, `glacier`,
  `viridian`; `underwater:` also `sand`, `rock`,
  `coral`, `ice`, `abyss`, `waterline`; `mirror:` `horizon`, `side`, `four`, `kaleido`), `piece:<name>` places one set
  piece (`chamber`, `branch`, `catwalk`, `fan`, `gate`; `canyon`, `room`, `pyramids`, `arch`, `mountains`;
  `terminalroom`, `termwindow`, `textbridge`, `servertower`; `skyisle`, `cloudpillar`, `cloudanvil`, `farstorm`,
  `skyhalo`, `sunrays`; `planet`, `belt`, `station`, `ringplane`; `pillar`, `vent`) and `fill:off` builds no fill,
  as 0.43.0 drew the worlds. A forced style word needs its world: `?vg-debug=world:tunnel,tunnel:carved`.
  Words for the places: `land:<name>` (`waves`, `pipes`, `grooves`, `garden`, `clouds`, `whirl`, `stairs`,
  `arches`) and `world:<name>` (`sea2`, `instrument`, `cave`, `machine`, `library`) show one for every seed;
  `form:<build>` holds its build, `guest:<name>` or `guest:none` its visitor, `mix:on`, `mix:off` or
  `mix:city+beacons` what else comes in, and `lights:live` or `lights:<bars|frames|panels>` the light in it.
  `arc:on`, `arc:off` or `arc:all` what a song builds, `pattern:on` or `pattern:off` the one rhythm, `fold:on` or
  `fold:off` the folding ground, `city:on` or `city:off` the city, `turn:<figure>`, `turn:off` and `roll:on`,
  `roll:back`, `roll:off` the camera's turns, `fly:<now|fast|faster>` its speed. `call:ball` and `call:wheel` hold the
  ball of mirrors or the wheel of drops there, `call:off` has neither. `contrast:off` leaves the picture's light as
  it is drawn, `contrast:all` keeps every colour and `contrast:one` keeps one, whatever the song does.
  `beacon:<kind>`, `cut:<kind>` (`whip`, `topdown`, `punch`, `barrel`, `zoom`, `reverse`) and `arch:<name>` (a land
  shape: `valley`, `canyon`, `delta`, `archipelago`, `mesas`, `coast`, `gorge`, `spires`, `highlands`, `fjord`,
  `twins`, `tablelands`, `lakes`, `badlands`, `cliffs`, `needles`).

More on how it is built is in [Void Garden's design page](../design/web-voidgarden.md).

## web

svolderd serves the web UI on a port of its own, `127.0.0.1:8738` by default. The
`[web]` table is off until enabled ("Web UI" above is the guide):

```toml
[web]
enabled       = false                   # no listener at all unless true
listen        = "127.0.0.1:8738"        # a socket address; loopback by default
auth          = "token"                 # "token", or "none" for a loopback listen address only
writes        = true                    # false makes a read-only dashboard
# max_volume_db = -10.0                 # optional cap, in dB, on a volume the page sets
guest         = "none"                  # "read" lets anyone who reaches the page look
# url         = "https://svolder.home.lan/"   # the address links and QR codes carry
hosts         = []                      # extra Host names clients may use, e.g. a proxy's
origins       = []                      # extra Origins a proxy presents
# token_file  = "/run/secrets/web"      # optional; read the token from this file
https         = false                   # true serves the page over https too
https_listen  = "127.0.0.1:8739"        # "0.0.0.0:8739" reaches your phone
# https_certificate = ""                # your own, a PEM file with its chain; empty: svolder makes one
# https_key         = ""                # its key, PEM; both or neither
```

These are config errors, each naming its key:
`web.listen "X" must be an address and port, such as "127.0.0.1:8738"`;
`web.auth = "none" needs a loopback listen address`; `web.guest "X" must be "none" or "read"`;
`web.max_volume_db must be a finite number`; `web.url "X" must be an http:// or https:// address
with no query or fragment, such as "https://svolder.home.lan/"` (an address without a final `/` gets
one); `web.hosts entry "X" must be a host name or address, with an optional port (such as
"svolder.home.lan" or "svolder.home.lan:8738")`;
`web.origins: "null" would admit any sandboxed page`; and `web.origins: "X" must be a scheme and a
host, with a port where it is not the scheme's own, such as "https://svolder.home.lan"`.
For https: one of `https_certificate` and `https_key` without the other; while `https = true`, the
same port as `listen` (`http and https need a port each`) and `auth = "none"` with an
`https_listen` off loopback. `SVOLDER_WEB_HTTPS` and `SVOLDER_WEB_HTTPS_LISTEN` give `https` and
`https_listen` where the file has none.

An origin is `http` or `https`, the host and, where it is not the scheme's own (80, 443), the port;
unlike `[mcp] origins`, a port is not required. Two warnings, printed by `svolder` on standard error
and logged by the daemon, say what cannot work and change nothing: `web.guest = "read" has no effect
with web.auth = "none": every visitor is signed in`, and `[web] listen A and [mcp] listen B share
port P; the second to start cannot listen` (both sections on, on one port, on addresses that
overlap).

The token comes from the first of these that is set: the `SVOLDER_WEB_TOKEN` environment variable
(when not empty), the file `token_file` names, and a file svolder generates,
`$XDG_STATE_HOME/svolder/web-token` (`~/.local/state/svolder/web-token`; 32 random bytes, base64url
without padding, 43 characters, mode 0600). It is a different token from the MCP server's. A token
file, generated or named, that group or others can read is refused with its mode named, and with the
environment variable or `token_file` set svolder generates nothing. It is never logged and never
shown by `config show` or `daemon status`.

The server follows a reload like the MCP server: an unchanged `[web]` keeps its port and reads the
token again, a changed one restarts the listener, `enabled = false` closes the port. An address that
cannot be bound, or a token that cannot be had, is logged without the token and shown by
`svolder daemon status` as `web: cannot listen on ADDR: WHY`; the daemon keeps serving its socket
and its devices, and the next reload tries again. The preset writes of the page and the TUI's Web UI
box send the reload, so a section a hand edit changed meanwhile takes effect then.

**Every request** meets, in order:

- A `Host` header the server answers to, else `403` with an empty body. The list is the address it
  is bound to (with its port; on a loopback address also `localhost`, `127.0.0.1` and `[::1]`; every
  `Host` where `listen` is `0.0.0.0` or `::` and `hosts` is empty) plus `hosts`, where an entry
  without a port matches any port and one with a port that port only (on the https listener, an
  entry with http's port also matches https's port: `pi.lan:8738` also reaches
  `https://pi.lan:8739`). Port 80 or 443, in `hosts` or
  in `listen`, counts as no port, since browsers leave those two out. With `hosts` set, a wildcard
  listen answers to those names and the loopback names only.
- For a POST, one `Origin` header, an `http` or `https` origin whose host and port are the request's
  own `Host`, or one of `origins`; none, `null`, a second `Origin` or any other is `403` with an
  empty body. A GET is not checked for an `Origin`.
- For a POST, a `Content-Type` of `application/json`, else `415`
  (`a request's body is JSON (Content-Type: application/json)`), so a cross-site HTML form cannot
  send one; and a body of at most 16 KiB, else `413`; a body that does not arrive in 5 seconds is
  `408`.

A request head over 16 KiB, or one that takes more than 5 seconds to arrive (and, on a connection
kept alive, the next one), is dropped by the shared accept loop, which holds at most 64 connections
at once and closes one past that as it is accepted. A connection whose client takes nothing of its
answer for 30 seconds is closed too; a slow one that keeps reading, and an event stream with nothing
to say, stay open. What counts is what the client's system takes: one with a large buffer to empty
first takes nothing for a while, so a client that reads a few kB a second behind it can be closed.

Every answer, a refusal included, carries `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: no-store` (the files under `assets/`
say `no-cache` and carry an `ETag`, answered `304` to a matching `If-None-Match`); an HTML answer
adds a `Content-Security-Policy` that allows nothing but the page's own files: no inline script, no
inline style, nothing from another origin, no framing. The page's fonts, scripts and stylesheet are
served by the daemon, so a page loads nothing from elsewhere.

**The cookie** is `svolder_web_<port>`, named for the port the server is bound to, since browsers
share cookies between ports of one host: `v1.<login seconds>.<mac>`, an HMAC-SHA256 of the login
time keyed by the token. It is set `HttpOnly; SameSite=Strict; Max-Age=34560000` (400 days, renewed
by every page load with the same login time), with `Secure` where `[web] url` starts `https://` or a
proxy sent `X-Forwarded-Proto: https`, and with no `Path` or `Domain`, so a browser scopes it to the
directory the page is mounted at. With `https = true` the `url` alone no longer makes it `Secure`,
since a browser drops such a cookie on plain HTTP. Over svolder's own https the cookie is
`__Host-svolder_web_<port>`, named for the https port, signed over a text of its own, and `Secure`
for every path; a POST there needs an `https` `Origin`, and `X-Forwarded-Proto` is not read. A
cookie whose login is more than three years old is refused, and the sign-in page says so. Nothing is
stored on the server: a rotated token invalidates every cookie, and a restart invalidates none.

**The endpoints** are private; they change with the page, and a script has no business with them.
Their status codes, for anyone reading a log or a proxy's trace: `GET /` is the page, or the sign-in
page for a browser that is not signed in (unless `guest = "read"`); `assets/FILE` and
`manifest.webmanifest` need no sign-in, nor does `svolder.crt`, which only the https listener
answers and only for svolder's own certificate; an unknown file or path is `404` with an empty body;
`GET api/v1/session` answers `{"signed_in":…,"guest":…,"writes":…}`.

`POST login` takes `{"token":"…"}` or `{"link":"…"}` (`400` for neither or both, `401` for a wrong
token or for a link code that has been used or has ended) and `POST pair` takes `{"code":"…"}`
(`401` for a wrong code, saying how many tries are left, or for one that has ended), each answering
`200` with the cookie; `POST logout` answers `200` and clears it. Reads under
`api/v1/devices/DEVICE/` (`model`, `strip`, `series`), `api/v1/events` (the server-sent stream),
`api/v1/fleet` and `api/v1/host` answer `401` with an empty body to a visitor who is neither signed
in nor a guest, and `404` for an unknown device.

`GET api/v1/devices/DEVICE/series?ids=signal,volume&secs=1800` answers the last `secs` seconds (at
most the half hour the daemon keeps, which is also what it answers without `secs`) of the readings
named, one point a second at most: `signal` is the signal strength in dBm, heard whenever the daemon
catches the device's advertisement (so not while it is connected), and every other id is the key of
one of the device's controls, whose points are raw readings. Without `ids` it answers the device's
key readings, the ones its profile marks. An id that names nothing is listed under `refused` and
the others are still answered. An id asked twice is answered once, and more than 32 different ids
in one request are a `400` that says so.

Writes (`controls/KEY`, `volume`, `volume/stop`, `volume/gestures`, `connect`, `eq/mode`, `eq/bands/N`, `eq/loudness`,
`presets`, `presets/recall`, `presets/rename`, `presets/delete`, `device-presets/recall`,
`device-presets/save`, `device-presets/apply`, `hops`, `hops/edit`, `hops/remove`, `hops/move`)
answer `401` to a guest
(`Sign in to change this`) or an unsigned visitor, `403` while `writes = false`
(`Read-only: [web] writes is off`), `400` for a body that does not parse or a control the page
cannot change, `404` for an unknown device, control, band or preset, `409` with the words of a
refusal (the daemon's, a volume rule's, a configuration file that cannot be written), `422` for a
value that is not a number in its unit, a name a preset or a hop cannot have or a hop that cannot
take that edit, and `204` for a write a newer one replaced. Every error body is `{"error":"…"}`.

In the device's model (`model`, and the `volume` events of the stream) `volume` carries
`walk_step_ms` for a device that goes to the level written step by step: how many milliseconds it
takes for each, from its profile. It is absent for every other device; absent or 0 says that the
volume is there at once.

`POST api/v1/devices/DEVICE/volume` takes `{"raw", "from"?, "drag"?, "hold"?}`: `raw` is the
device's step to go to.
With `from`, the step the change was counted from, `raw - from` is a press up or down: `from` is the
step the volume was at, or the one asked for just before, or for a press up during a climb the step
it climbs to. If the volume has moved since, it goes no further than that press from where the volume
is now, or from the target of a climb that is still on, and it is refused (`409`) while the device
has not reported its volume since it connected. An answer of `{"landed":{…}}` has the step the volume
ends at as `raw`, and as `reads` where it is as long as it is still on its way there (a Kara takes
some seconds). `drag` is a number the page picks for each drag and
sends with every step of it. With `"hold":true` nothing is written: `raw` is where the finger took
hold, or came down to the volume, the step the page shows, and the steps of the drag are judged from
there.

`POST api/v1/devices/DEVICE/volume/gestures` takes what a hand did and leaves the counting to
svolderd: `{"from", "run"?, "gestures"}`. `from` is a name the page makes up each time it is loaded,
held to what a device's name can be (at most 40 characters, no control character, not blank; `422`
otherwise), `run` the `run` of the goal it heard last, and `gestures` a list, oldest first, each with the page's
next number as `n`, which counts up from 1, and what was done as `do`:

- `{"n":1,"do":"press","by":-1}`: a press of so many steps, up or down;
- `{"n":2,"do":"level","raw":45,"shown":50}`: a touch at `raw` while the page showed `shown`; one below
  that can only lower the volume;
- `{"n":3,"do":"hold","raw":50}` and `{"n":4,"do":"pull","raw":47}`: a pointer that took hold of the
  volume, and where it is now;
- `{"n":5,"do":"stop"}`: whatever is on its way up ends;
- `{"n":6,"do":"most","raw":45}`: the volume is to be no higher than `raw`.

It is answered at once, before the device has done anything:
`{"taken":6,"goal":{"raw":45,"n":12,"run":"kJ3…","hands":[{"from":"p1","taken":6}]}}`. `taken` is the number
of the last gesture svolderd has. A page sends every gesture again until it hears that number or a
higher one, and one that is taken is never done twice. `goal` is where the volume is going by
everything asked of it, by any hand, the knob included; `raw` is `null` while the volume was never
read. Of two goals with one `run` the one with the higher `n` is newer; one with another `run` is newer
than any before. `hands` lists the last pages and programs that sent gestures, with how far theirs are
in the goal, and as `missed` (`{"n","text"}`) the last one that could not be done, with why. An empty
list of gestures only asks for the goal. After a refusal (`4xx`) none of them is taken. After any other
answer that is not `200`, or none, they may be, and a page sends them again. The stream sends the goal as a `goal` event each time it changes, to a guest without `hands`.

`POST api/v1/host/speakers` is a write like the others and changes the computer's virtual speakers
(No room · HRTF, With room · BRIR): `{"on"?, "set"?, "done"?}`, where `set` is the id of a fetched
set (the view's `sets` lists them). Choosing a set rebuilds the chain once while they play; on
rebuilds it once when the chain does not hold the set yet; off is live; turning them on turns
crossfeed off in the same update and the other way round. A body that names nothing, a set that is
not fetched and no set chosen are each a `409` in the daemon's words. The view is `eq.speakers`.

`POST api/v1/host/bypass` is a write like the others and turns the computer's bypass on or off:
`{"on"}`. On turns the EQ and every stage off as one change and keeps which ones played; off brings
back exactly those. On with nothing playing is a `409` in the daemon's words, as is a restore the
daemon cannot make (the bypass then stays on); a body that is not `{"on": true|false}` is a `422`.
`api/v1/host` carries the bypass under the computer's `eq` as `bypass` (`on`, and `held` with `eq`,
`loudness`, `crossfeed`, `speakers` and `tube`) and the chain's levels as `levels` (`eq_db`,
`space_db`, `tube_db` (the tube stage's level, 0 until the chain holds it), `total_db`,
`climb_to_db`, `passthrough`, `untouched` and `words`); a host that has none sends `null`.

`POST api/v1/host/loudness` is a write like the others (it needs `writes` and a signed-in visitor)
and changes the computer's loudness:
`{"on"?, "strength_pct"?, "reference_pct"?, "reference_now"?, "done"?}`. A body that names nothing
is a `409`, as is a refusal in the daemon's words (a value that is not a finite number). A change
while loudness is unavailable is accepted and saved. The daemon snaps every number to its step and
holds it to its range; `done` is false while a drag or a held button goes on and, when absent, true.
`api/v1/host` carries the view under the computer's `eq` as `loudness`: `on`, `strength_pct`,
`reference_pct`, `volume_pct`, `depth_db`, `lift_db`, `mids_db`, `treble_db`, `following`, `note`,
`unavailable`, `curve` (the stage as played, 61 points) and `ranges`; it is absent from a daemon
without loudness.

`POST api/v1/host/crossfeed` is a write like the others (it needs `writes` and a signed-in visitor)
and changes the computer's crossfeed: `{"on"?, "model"?, "preset"?, "amount_pct"?, "crossover_hz"?,
"delay_ms"?, "done"?}`. A body that names nothing is a `409`, as is a refusal in the daemon's words
(an unknown model or preset, a delay for Mid/Side bass, crossfeed that cannot be changed now). The
daemon rounds every number to the model's step and holds it to its range; `done` is false while a
drag or a held button goes on and, when absent, true. `api/v1/host` carries the crossfeed's view
under the computer's `eq` as `crossfeed`: `on`, `model`, `preset`, `edited_from`, `amount_pct`,
`amount_db`, `feed_db`, `crossover_hz`, `delay_ms`, `delay_floor_ms`, `delay_settable`, `delay_own`,
`output`, `note`, `off_reason`, `unavailable`, `curve` (`hz`, `same_db` and `other_db`, 61 points
each) and `models` (every model's words, presets and ranges).

`POST api/v1/host/tube` is a write like the others (it needs `writes` and a signed-in visitor) and
changes the computer's tube stage by one thing at a time, as the stage's own change is spelled:
`{"kind": "on"}`, `off`, `roll`, `reset`, `{"kind": "voicing", "word": "set"}`,
`{"kind": "preset", "word": "modern-otl"}`, `{"kind": "knobs", "values": {"amount": 6}}` (the
stage's knob names), `{"kind": "tube_type", "word": "6922"}`, `{"kind": "number", "n": 4242}` and
`{"kind": "drive_follows_volume", "on": true}`. A word that names nothing, a knob that is none and a
number outside its range (a `zout` outside its voicing's) are each a `409` in the daemon's words and
change nothing; a body that is no change is a `400`. `api/v1/host` carries the stage under the
computer's `eq` as `tube`.

**The routes at a glance**, every one the daemon serves under `api/v1/` with its method. A segment
that varies is in capitals (`DEVICE` is a device's name or unit id (a guest names it by its name or
product name only), `JOB` a job's number, `N`, `KEY` and `BAND` what the paragraphs above name). *Takes* is the body's fields (a GET's query fields start
with `?`), `none` for a route that reads nothing, and `not listed` where the paragraphs above and
below are all there is. The table is checked against the daemon's sources and the page's scripts
(`make routes-doc-check`): a route or a field missing here, or one the daemon does not serve, fails.

| Method | Route | Takes |
|---|---|---|
| POST | `api/v1/autoeq/import` | `force`, `name`, `target`, `variant` |
| POST | `api/v1/autoeq/preview` | `compare`, `target`, `variant` |
| POST | `api/v1/autoeq/search` | `query`, `refresh` |
| POST | `api/v1/autoeq/upload` | `force`, `name`, `text` |
| GET | `api/v1/devices` | `none` |
| POST | `api/v1/devices` | `name`, `passphrase`, `profile`, `unit` |
| POST | `api/v1/devices/DEVICE/connect` | not listed |
| POST | `api/v1/devices/DEVICE/controls/KEY` | not listed |
| POST | `api/v1/devices/DEVICE/default` | `none` |
| POST | `api/v1/devices/DEVICE/device-presets/apply` | not listed |
| POST | `api/v1/devices/DEVICE/device-presets/recall` | not listed |
| POST | `api/v1/devices/DEVICE/device-presets/save` | not listed |
| POST | `api/v1/devices/DEVICE/edit` | `name`, `passphrase`, `profile` |
| POST | `api/v1/devices/DEVICE/eq/bands/BAND` | not listed |
| POST | `api/v1/devices/DEVICE/eq/loudness` | not listed |
| POST | `api/v1/devices/DEVICE/eq/mode` | not listed |
| POST | `api/v1/devices/DEVICE/identify` | not listed |
| GET | `api/v1/devices/DEVICE/model` | not listed |
| POST | `api/v1/devices/DEVICE/presets` | `force`, `from`, `name` |
| POST | `api/v1/devices/DEVICE/presets/delete` | not listed |
| POST | `api/v1/devices/DEVICE/presets/recall` | not listed |
| POST | `api/v1/devices/DEVICE/presets/rename` | not listed |
| POST | `api/v1/devices/DEVICE/remove` | `none` |
| GET | `api/v1/devices/DEVICE/series` | `?ids`, `?secs` |
| GET | `api/v1/devices/DEVICE/strip` | not listed |
| POST | `api/v1/devices/DEVICE/volume` | not listed |
| POST | `api/v1/devices/DEVICE/volume/gestures` | not listed |
| POST | `api/v1/devices/DEVICE/volume/stop` | not listed |
| GET | `api/v1/events` | not listed |
| GET | `api/v1/fleet` | not listed |
| POST | `api/v1/hops` | not listed |
| POST | `api/v1/hops/edit` | not listed |
| POST | `api/v1/hops/move` | not listed |
| POST | `api/v1/hops/remove` | not listed |
| GET | `api/v1/host` | not listed |
| POST | `api/v1/host/bypass` | not listed |
| GET | `api/v1/host/cover` | not listed |
| POST | `api/v1/host/crossfeed` | not listed |
| POST | `api/v1/host/eq` | not listed |
| POST | `api/v1/host/eq/points` | not listed |
| POST | `api/v1/host/eq/points/N` | not listed |
| POST | `api/v1/host/eq/points/N/remove` | not listed |
| POST | `api/v1/host/eq/preset` | not listed |
| GET | `api/v1/host/frames` | `?only`, `?with` |
| POST | `api/v1/host/loudness` | not listed |
| POST | `api/v1/host/mute` | not listed |
| POST | `api/v1/host/press` | not listed |
| POST | `api/v1/host/speakers` | not listed |
| POST | `api/v1/host/tube` | not listed |
| POST | `api/v1/host/volume` | not listed |
| GET | `api/v1/scenes` | not listed |
| POST | `api/v1/scenes/delete` | not listed |
| POST | `api/v1/scenes/recall` | not listed |
| POST | `api/v1/scenes/rename` | not listed |
| POST | `api/v1/scenes/save` | not listed |
| GET | `api/v1/session` | not listed |
| POST | `api/v1/speakers/catalogue` | `none` |
| POST | `api/v1/speakers/fetch` | `id` |
| POST | `api/v1/speakers/forget` | `id` |
| POST | `api/v1/speakers/import` | `data`, `label`, `room` |
| POST | `api/v1/walk` | `tab` |
| POST | `api/v1/walk/JOB/answer` | `choice`, `text`, `run` |
| POST | `api/v1/walk/JOB/back` | `run` |
| POST | `api/v1/walk/JOB/cancel` | `run` |

The configured devices are read and written by a signed-in viewer with writes on, and by nobody else
(`401` and `403` as for the other writes, the list included): `GET api/v1/devices` lists them (unit,
name, pinned profile, the kind of passphrase, the default mark, whether connected and since when
not), `POST api/v1/devices` adds one (`{"unit":"…","name":"…"}`, with `profile` and `passphrase`
where wanted), and `POST api/v1/devices/DEVICE/edit` (`name`, `profile`, `passphrase`, each only
when the body carries it; `"profile": null` goes back to the detected profile), `/remove` and
`/default` act on the device its name or unit id names. Each answers the list as it stands
afterwards, and beside it `profiles`: every profile a device can be pinned to, by name
(`{"name":"bifrost3","display":"Bifrost 3"}`; `display` is left out where it would repeat the name,
and `"base":true` marks a profile that describes no product of its own), and `config_changed`: the
daemon's words that `config.toml` changed since its last reload or is missing, or `null`. An edit's
`profile` is taken when it is one of those names and refused as `invalid` otherwise; the list is
empty while a file in the profiles folder cannot be read, and every pin is refused then. The profile
is also the scale the volume is read on, so a device that has advertised a product with a profile of
its own is pinned from the page only to a profile for that product, or to a base profile that reads
the volume as the product's own does; any other is refused as `other_product`, and the TUI's device
editor still takes it. A device svolder has not heard since it started is pinned to none from the
page: it is refused as `not_found_yet`, and the words under the picker say to switch the device on
and pick again once svolder has found it. A
passphrase travels in a request's body only, and no answer carries one. A refusal is
`{"error":"…","reason":"…"}`: `422` for `taken` and `invalid`, `404` for `missing`, `409` for
`read_only`, `file_busy`, `other_product` and `not_found_yet`, `503` for `stopping`. While the daemon's `config.toml` is gone a write
is a `409` `read_only` too, and the page shows the daemon's missing-file words in place of the
read-only sentence. A body that is not what a route takes is a `400` with no `reason`, whose words
name the key at fault and never what the body held; a body over 4 KB is a `413` in plain text, which
the page never sends.

The scenes (a scene is a named set of sound settings: the computer's and each connected device's)
are listed and changed by a signed-in viewer with writes on, and by nobody else (`401` and `403` as
for the other writes, the list included). The daemon keeps them; the page model carries `scenes`
for such a viewer and no other, and `api/v1/events` sends a `scenes` event, with no `needs` word,
each time they change. Both hold the daemon's view: `scenes` (every scene with its `name` and its
`parts`, each a `who`, the word `computer` or the device's name now, and whether it is `present`
to be recalled), `on` (the scene that is on; absent while none is and while that is not known),
`recalled` (the scene last recalled, which outlives a restart of the daemon) and `known` (false
while a device is still reading a setting that could change which scene is on: the page says
reading, never none). `GET api/v1/scenes` answers that view. `POST api/v1/scenes/save` takes
`{"name":"…"}` (and `"force":true` to save over a scene of that name), `/recall` takes
`{"name":"…"}` (and `"confirm":true`), `/rename` takes `{"from":"…","to":"…"}` and `/delete` takes
`{"name":"…"}`. Rename and delete answer `{"name":"…"}`, the name as the config spells it; a save
answers the name and an `outcome` that lists, as parts that are `left`, each configured device that
is not connected (it is not in the scene); a recall answers `{"name":"…","outcome":[…]}`, one entry
per part (`who`, `status` one of `done`, `partial`, `left` and `failed`, and `notes`, the words for
what was left out), the computer's first. A recall that would play one preset on a device and on
the computer at once changes nothing and answers `409` with
`{"error":"…","ask":{"kind":"both_sides","name":"…","devices":[…],"question":"…"}}`: yes sends the
same request again with `"confirm":true`, which recalls the scene as it was saved. A refusal is `{"error":"…","reason":"…"}`: `422` for `bad_name` and `taken`, `409`
for every other reason (`missing`, `busy` while a device is still reading or applying a change,
`nothing_to_save` when no device is connected and the computer's controls are not there,
`read_only`, `file_busy`, `invalid`, `stopping`, `internal`).
A scene holds no volume, gain, mute or power: no such value is saved or set.

The device walk (scan, pick, name, passphrase test, write; see the design's
[device walk](../design/device-walk.md)) is run by the daemon and driven by the same viewers only
(`401`, `403`): `POST api/v1/walk` starts it and answers `{"job":N,"run":R}`;
`POST api/v1/walk/N/answer` takes `{"choice":N}` (from 0) or `{"text":"…"}` (a name, a passphrase),
and `/back` and `/cancel` take nothing; each answers `204`. `R` is the daemon's run stamp: job ids
restart with each run, so a body that adds `"run":R` to any of the three is refused `no_such_job`
when `R` is not the daemon's run now (a body with no `run` is let through). Where the walk stands
comes on `api/v1/events` with `needs=walk`, as `walk` events `{"run":R,"job":N,"state":{…}}`, each
state whole (its prompt, the devices heard so far, why the last answer was refused), the walk's last
state first; before them comes a `walk_run` event, `{"run":R}`. A start may carry `{"tab":N}`,
the number the page also puts in the stream's address (`tab=N`). A walk waiting for an answer whose
tab has had no such stream for 10 seconds gives way to the next start. A refusal is
`{"error":"…","reason":"…"}`: `409` for `busy` (another walk runs, its origin named) and
`not_waiting` (the walk is working on an answer, or has ended), `404` for `no_such_job`, `503` for
`stopping`. A walk nobody answers for 10 minutes ends cancelled. The passphrase travels in the
answer's body only, and no state or refusal carries it.

AutoEq is the daemon's: a signed-in viewer with writes on (a guest never makes the daemon reach the
internet, so `401` and `403` as above, the search included) searches the index with `POST
api/v1/autoeq/search` (`{"query":"hd650"}`, at most 60 characters; `"refresh":true` fetches the
index again), previews a measurement with `/preview` and saves one with `/import`, and saves a
file's text with `/upload`. A search answers `groups` (`{"key","name","variants"}`, each variant a
measurement with its `words`, AutoEq's recommended one first), `more` (headphones left out past
200), `measurements`, `fetched_unix` and a `note` when the cached copy was used. A measurement is
the `variant` a search answered (`name`, `source`, `form`, `rig`), and the side is
`"target":{"side":"device","device":"NAME"}` or `{"side":"computer"}`; an op that depends on a side
names it, there is no default side (a body without one is a `400`). `/preview` (`variant`, `target`,
`compare` for a second measurement) answers once, after the daemon's download and fit:
`{"preview":{…},"compare":{…}}`, each a `target` on 181 log-spaced points, the correction's
`preamp_db` and `peak_db`, and for a device a `fit` with its `response`, its `gap` spans (`from_hz`,
`to_hz`, where the fit misses by more than 2 dB), `rms_db`, `worst_db` and `worst_hz`. `/import`
(`variant`, `name`, `force`, `target`) and `/upload` (`text` of at most 64 KiB, `name`, `force`)
answer `{"name","filters","skipped"}`. The reasons add `not_listed` (`404`) and `unreachable`
(`502`) to the list above, and `busy` is `409`; a request that the client abandons cancels its
download. The upload's body may be 128 KiB and the others' 8 KiB. `POST
api/v1/devices/DEVICE/presets` also takes `"force":true`, which writes the device's bands over the
user's preset of that name (a built-in, an imported preset and the computer's side are refused,
`422` and `409`).

Virtual speakers' sets are the daemon's too, on the same terms (a signed-in viewer with writes on; a
guest `401`, a read-only page `403`, so a guest never makes the daemon reach the internet or the
disk). `POST api/v1/speakers/catalogue` answers `sets` (the catalogue's first, then the person's
own: `id`, `room` as `with` or `no`, `label`, `licence`, `credit`, `source_url`, `bytes`, `own`,
`room_name` and `term` (the choice's words, With room / No room and BRIR / HRTF), `fetched`,
`damaged` in words when a stored set cannot be played, and for a fetched set `angles`, `taps_ms`,
`rate`, `loudness_db` and `cut`), `fetching` (false when this daemon reaches nothing, with the words
in `note`) and `max_sets`. `/fetch` (`{"id":"…"}`, a catalogue id) and `/import` answer once, after
the daemon's download, check and conversion: `{"set":{…},"evicted":[…]}`. `/import` takes the file
as base64 in `data` (at most 32 MiB of file; a larger one imports with the CLI), an optional `label`
(default `Own file`) and `room` (`with` or `no`, default `no`); it never takes a path. `/forget`
(`{"id":"…"}`) answers `{"id"}`. The reasons add `not_listed` (`404`, an id the catalogue does not
list or a source that answers 404), `unreachable` (`502`, fetching off, a source that cannot be
reached, or a download that is not the file the catalogue pins), `invalid` (`422`, a file the
converter refuses, in words), `missing` (`404`, a set that is not stored) and `busy` (`409`, a fetch
or import is running, or the set plays now); a request that the client abandons cancels its job. The
import's body may be about 43 MiB and take up to 60 seconds to arrive (the others' 4 KiB and 5
seconds); two imports are read at once, a third is refused `409` `busy`.

While an imported preset is on the device, or recalled and edited, the device's model carries it as
`tone.overlay` for the curve to draw (`name`, `origin`, `target`, `fit`, `gap` spans as `[from_hz,
to_hz]`, `gap_db`, `rms_db`, `worst_db`, `worst_hz`, `preamp_db`, `peak_db`); the numbers are the
daemon's, worked out from the bands on the device now: an edited band moves them with the curve.

A write that lands answers JSON with `parts`, the parts of the device's model it changed as they
stand after it (a control: `controls` and, on an amp, `power`; the mode, a band and the loudness:
`tone`; a preset's recall: `tone` and `presets`; a preset's save, rename and delete: `presets`; a
slot's recall or save and a built-in setting: `device_presets`), and where the page says something
about the write, `toast`, its words (`Mode set to EQ`, `Recalled Preset 2`, `Saved to Preset 2`,
`Bass Boost on`, `Bass Boost is already on`).

The hop writes edit the configuration file as `svolder hops` does and answer `{"hops": [...]}`, the
hops as the fleet's model lists them. `hops` takes `{"name", "kind", "note"?, "after"?}` for a
declared hop or `{"device", "note"?, "after"?}` for a configured device, and puts it last;
`hops/edit` takes `{"id", "name"?, "kind"?, "note"?, "after"?}`, a key left out keeping what the hop
has, `"note": null` taking its note away and `"after": ""` taking its `after` away (`null` or a missing
`after` keeps it); a hop that links a device keeps its name and kind;
`hops/remove` takes `{"id"}`; `hops/move` takes `{"id", "to"}`, counted from 0. A configuration file
that cannot be written is a `409` that starts `Saving hops is off:`, the writer's refusals are a
`422` and an id no hop carries is a `404`.

`device-presets/recall` takes `{"slot": N}` and `device-presets/save` takes `{"slot": N,
"confirm": true}`, each sent as the device's recall or save command of that slot in order behind the
writes in flight; a slot the device lacks is a `422` (`a slot is 1 to 3`), and a save without
`"confirm": true`, or with anything else as `confirm`, is a `422` that sends nothing.
`device-presets/apply` takes `{"name": "Bass Boost"}` and applies that built-in setting as one batch
(a name the device does not list is a `409` that lists its settings); all three are a `404` on a
device with no presets of its own, and answer the part for the page or `{"slot","name"}` and
`{"name","writes"}` as JSON. A slot is no control, so `controls/recall` and `controls/save` are a
`404`.

`eq/bands/N` takes `{"param": "f"|"g"|"q", …}` and exactly one of `"step"` (one step either way),
`"value"` (a number, or text in the parameter's unit) and `"raw"` (the device's step itself, 0 to
127; another number is a `422`, `a step is 0 to 127`, and a step a band has no value for a `409`,
`that step has no value`); more or fewer than one is a `400`.

### web

Opens the web UI in this computer's browser, signed in, or with `--qr` prints the link for a phone.
It asks the running daemon for a link code (it needs the daemon, which serves the page, so
`--transport` does not apply), builds the link from the page's address and the code, and either
hands it to `xdg-open` or paints it.

Without `--qr` it says on standard error `svolder: opening the web UI in your browser: ADDRESS`,
where ADDRESS is the listen address with a wildcard one read as loopback; when `xdg-open` cannot be
run or cannot open the browser it says why, `svolder: WHY; open this link within 5 minutes, once:`,
and prints the link on standard output. With `--qr` it prints the QR code in half-block characters,
the link, and `Scan within 5 minutes; it signs in one browser.`, and the address in it is the
phone's (see "From a phone"). With no daemon, or a daemon whose web UI is off, it exits 1 saying so
and naming the fix:

```
svolder: no daemon answers on /run/user/1000/svolder.sock: the daemon serves the web UI; svolder daemon restart starts one, and `svolder web on` turns the web UI on
```

```
Open the web UI, turn it or its https on or off, or print a code or its token

Usage: svolder web [OPTIONS]
       svolder web <COMMAND>

Commands:
  on           Turn the web UI on: `[web] enabled = true`, which a running daemon acts on at once
  off          Turn the web UI off: `[web] enabled = false`, which a running daemon acts on at once
  guest        Let visitors without a sign-in read the web UI's device screens, or not: `[web] guest`
  pair         Print a six-digit code that signs in one browser within five minutes
  https        Serve the page over https too, or stop: http goes on as before
  certificate  Show the certificate https uses, make a new one, or save the file a phone can trust
  token        Print the token the web UI's sign-in page takes, and nothing else
  help         Print this message or the help of the given subcommand(s)

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --qr                     Print the link as a QR code for a phone, in place of opening it here
      --http                   With --qr, carry the plain http address while https reaches the network
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web on, web off

Turns the web UI on or off. With a daemon running, the daemon makes the switch: it writes
`enabled` under `[web]` in the configuration file it reads and reloads, which starts or stops the
page at once, with no restart, also for a page that never ran. The verb prints the line
`svolder daemon status` has for the page, `web: listening on 127.0.0.1:8738 (token, writes)` or
`web: off`, on standard output.

The verb exits 0 only when the page stands as asked. A page turned on that cannot listen exits 1
with ``web: cannot listen on ADDR: WHY ([web] enabled = true is written; `svolder web off` takes
it back)``. A page the daemon's answer still shows as it was, because its reload failed or took
longer than the five seconds the write waits, exits 1 with `web: off ([web] enabled = true is
written and the daemon has not acted on it: svolder daemon status)`. A daemon that refuses the
write (a read-only file, a file that does not parse, a daemon that is stopping) exits 1 with its
words. A daemon too old to make the switch is not written around: ``the daemon (VERSION) cannot
switch its servers, which this svolder asks it to. Run `svolder daemon restart` ``.

With no daemon (no socket, or one nothing listens on) the verb writes the key itself, prints
`web: on in PATH` (the configuration file), and says on standard error `svolder: nothing answers
on SOCKET: the web UI starts with the next daemon`. A file that is not there is made from the
template. A socket that cannot be tried (one this user may not open, a path too long for a
socket) may have a daemon behind it, so the verb writes nothing and exits 1 with `cannot reach
the daemon's socket SOCKET: WHY`. Where `SVOLDER_WEB_ENABLED` already turns the page on and the
file has no `enabled`, `web on` writes nothing and `web off` writes `enabled = false`, which wins
over the variable.

```
Turn the web UI on: `[web] enabled = true`, which a running daemon acts on at once

Usage: svolder web on [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

```
Turn the web UI off: `[web] enabled = false`, which a running daemon acts on at once

Usage: svolder web off [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web guest on, web guest off

Lets visitors without a sign-in read the page, or stops it: `guest = "read"` or `guest = "none"`
under `[web]` (see "Guest read"). It is the same switch as `web on`: with a daemon running, the
daemon writes the key in the configuration file it reads and reloads, and the running page serves
the new mode at once, with no restart. The verb prints the line `svolder daemon status` has for the
page, which says `guest read` while guests may look, and exits 0 when the page stands as asked.
A page that is off is not a failure: the key is written and a note on standard error says that no
one sees it until `svolder web on`. A page the answer still shows with the old mode exits 1 with
`... ([web] guest = "read" is written and the daemon has not acted on it: svolder daemon status)`;
a daemon that refuses the write exits 1 with its words, and a daemon too old to have the request is
not written around: ``the daemon (VERSION) cannot switch the guest view, which this svolder asks it
to. Run `svolder daemon restart` ``.

With no daemon the verb writes `guest` itself, prints `web guest: on in PATH`, and says on standard
error that the mode applies with the next daemon (a daemon that started meanwhile and reads the
file is told to reload). With `auth = "none"` there are no guests: `guest on` still exits 0, with a
note on standard error that every visitor is signed in and the guest view changes nothing.

```
`[web] guest = "read"`, which a running daemon acts on at once

Usage: svolder web guest on [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

```
`[web] guest = "none"`, which a running daemon acts on at once

Usage: svolder web guest off [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

```
Let visitors without a sign-in read the web UI's device screens, or not: `[web] guest`

Usage: svolder web guest [OPTIONS] <COMMAND>

Commands:
  on    `[web] guest = "read"`, which a running daemon acts on at once
  off   `[web] guest = "none"`, which a running daemon acts on at once
  help  Print this message or the help of the given subcommand(s)

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web pair

Prints a six-digit pairing code on standard output, and on standard error where to type it and how
long it lasts, with the way round a code that has been used up:

```
svolder: type it within 5 minutes on the web UI's sign-in page, under "or pair this browser": http://192.0.2.10:8738/; if it stops working, `svolder web` opens a link and `svolder web --qr` shows one for a phone, and neither can be used up by anyone else's tries
```

One code is open at a time and a new one replaces it; it signs in one browser and five wrong tries
end it, which anyone who can reach the page can do, hence the fallback the message names. The
address is the phone's where one can be worked out, else this computer's. It gives the same errors
as `svolder web` where there is no web UI to ask.

```
Print a six-digit code that signs in one browser within five minutes

Usage: svolder web pair [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --http                   Name the plain http address while https reaches the network
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web https on, web https off

Turns https on or off (see "Over HTTPS"). With a daemon running, the daemon writes `[web] https`
(and, for `on`, `https_listen` where nothing names one) and acts on it at once. `on` prints where
https listens, whose certificate it shows and its fingerprints; it exits 1 when https is written and
cannot serve, or is still opening, with the reason. With the web UI off it writes the key and says
https opens with `svolder web on`; no certificate is made before that. With no daemon both write the
file and say so, `on` with the address https will open on. `off --forget` deletes svolder's own
certificate and key once https is closed, and leaves files of your own alone; it needs a running
daemon, and exits 1 without one.

```
Serve the page over https too, or stop: http goes on as before

Usage: svolder web https [OPTIONS] <COMMAND>

Commands:
  on    `[web] https = true`, reaching your network, which a running daemon acts on at once
  off   `[web] https = false`, which a running daemon acts on at once
  help  Print this message or the help of the given subcommand(s)

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

```
`[web] https = true`, reaching your network, which a running daemon acts on at once

Usage: svolder web https on [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

```
`[web] https = false`, which a running daemon acts on at once

Usage: svolder web https off [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --forget                 Delete the certificate and key svolder made as well
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web certificate

Prints where the certificate comes from, its last day, its names and its fingerprints, with the
daemon's notes on it (ending soon, made anew, a changed file not taken) on standard error. It needs
the daemon. `--renew` makes a new one of svolder's own at once, shown from the next connection on;
open pages go on. It is refused while https is off or failed, and with your own certificate.
`--save FILE` writes the certificate of svolder's authority, which a device can be told to trust; a
file that is there is written over only when you say yes at the terminal. With your own certificate
there is no such file.

```
Show the certificate https uses, make a new one, or save the file a phone can trust

Usage: svolder web certificate [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --renew                  Make a new certificate now; every browser asks once more
      --save <FILE>            Write the certificate a phone can be told to trust to FILE
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```

### web token

Prints the token the sign-in page's Token field takes and nothing else on standard output, so
`$(svolder web token)` is the token; messages go to standard error.

It behaves as ["mcp token"](mcp.md#mcp-token) does for the MCP server, over its own token
(`SVOLDER_WEB_TOKEN`, `[web] token_file`, `$XDG_STATE_HOME/svolder/web-token`): the first call
creates the generated file, `--rotate` replaces it, prints the new one and sends a running daemon a
reload, with the same three notes on standard error
(`svolder: the daemon now accepts only the new token`,
`svolder: no daemon is running, so none uses the new token yet`, `svolder: the daemon did not reload
(WHY): it still accepts the old token until you run svolder daemon restart`), the same refusals for
a token from the environment variable or `token_file` or from another token than the daemon's, and
the same warning when the daemon uses another token than the one printed. Rotating also signs every
browser out and ends every open code.

```
Print the token the web UI's sign-in page takes, and nothing else

Usage: svolder web token [OPTIONS]

Options:
  -d, --device <DEVICE>        Device selector: a unit-id prefix or a product name. Optional with one device
      --rotate                 Replace the generated token with a fresh one before printing it
      --transport <TRANSPORT>  Where a device verb runs: `auto` (the daemon when it is running, else a direct BlueZ session), `daemon` (the daemon, failing when none can be reached), `ble` (direct BlueZ), or `fake` (in-process) [env: SVOLDER_TRANSPORT=] [default: auto]
      --adapter <ADAPTER>      Bluetooth adapter for a direct BlueZ session, by name (hci0) or by address. Defaults to the configured `adapter`, else the first one [env: SVOLDER_ADAPTER=]
      --socket <SOCKET>        Daemon socket to use. Defaults to the runtime directory's `svolder.sock` [env: SVOLDER_SOCKET=]
      --no-start               Use only a daemon that already answers on the socket: start no socket unit, no daemon and no direct BlueZ session, and exit 3 when none answers. Overrides `--transport` [env: SVOLDER_NO_START=]
  -v, --verbose                Print the backend choice — a daemon, or a direct transport — to stderr
  -h, --help                   Print help
```
