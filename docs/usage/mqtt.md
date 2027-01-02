<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# MQTT and Home Assistant

Publishing the daemon's devices to an MQTT broker and controlling them from Home Assistant. Back to
the [usage index](README.md).

## MQTT and Home Assistant

MQTT is a small publish/subscribe protocol. A **broker** (Mosquitto, or the one Home Assistant ships
as an add-on) relays messages; clients **publish** to named **topics** (`svolder/…/state`) and
**subscribe** to the topics they care about. A **retained** message stays on the broker, so a client
that subscribes later still gets the last one. A **last will** is a message the broker publishes for
a client that disappears without saying goodbye. Home Assistant's **MQTT discovery** watches
`homeassistant/…/config` topics: a client that publishes a config there makes an entity appear, with
no YAML.

`svolderd` can publish every device it holds to a broker, announced so Home Assistant finds each one
on its own, and — only when you allow it — take commands back. Only the daemon connects, since it
holds the devices; a direct session (`--transport ble` or `fake`) publishes nothing, and the CLI and
the TUI see the MQTT client through `svolder daemon status`. It speaks MQTT 3.1.1 over plain TCP,
with a username and password when the broker wants them; there is no TLS. For a broker that only
speaks TLS, see "A TLS-only broker" below.

### Turning it on

The MQTT client is off unless it is turned on: without an `[mqtt]` section, or with `enabled =
false`, the daemon opens no connection to anything. It needs a broker `host`; everything else is
optional. Four front doors set the same keys, and the table below says which does what.

```toml
[mqtt]
enabled = true
host = "192.168.1.10"      # the broker
port = 1883                # default
username = "svolder"       # the broker's login; Home Assistant's broker requires one
password = "…"             # SVOLDER_MQTT_PASSWORD overrides it
client_id = "svolder-myhost" # default: "svolder-" + the host name + a hash of the socket
base_topic = "svolder"     # default
discovery_prefix = "homeassistant"  # default; "" turns discovery off
commands = false           # default
max_volume_db = -10.0      # optional cap on a command's volume
```

| Key | `config.toml` | TUI (Settings, Connect) | CLI | Environment |
|---|---|---|---|---|
| on or off | `enabled` | MQTT client | `svolder mqtt on`, `off` | `SVOLDER_MQTT_ENABLED` |
| broker host | `host` | MQTT broker host | `svolder mqtt set host NAME` | `SVOLDER_MQTT_HOST` |
| broker port | `port` | MQTT broker port | `svolder mqtt set port N` | `SVOLDER_MQTT_PORT` |
| login name | `username` | MQTT username | `svolder mqtt set username NAME` (empty takes it away) | `SVOLDER_MQTT_USERNAME` |
| login password | `password` | MQTT password (masked; Tab shows it; an empty line keeps it, Delete twice clears it) | `svolder mqtt password` (typed twice without echo, or the first line of standard input; `--clear`) | `SVOLDER_MQTT_PASSWORD` |
| commands back | `commands` | MQTT commands | `svolder mqtt set commands on`, `off` | none |
| client id, topics, cap | `client_id`, `base_topic`, `discovery_prefix`, `max_volume_db` | none | none | none |

For `enabled`, `host`, `port` and `username` the file wins: the variable is the default where the
file has no such key, as `SVOLDER_WEB_ENABLED` is for the web UI, so a container's compose file
configures the MQTT client with no file written. `SVOLDER_MQTT_PASSWORD` is the other way round: set
and not empty, it wins over the file's `password`, so a password need not sit in the file at all.
The TUI's password row says `from SVOLDER_MQTT_PASSWORD` when this session has the variable set. A
value the variable cannot take (`SVOLDER_MQTT_PORT=abc`, `SVOLDER_MQTT_ENABLED=maybe`) is refused by
the variable's name.

The host is the broker's name or address alone (`homeassistant.local`, `192.168.1.10`, `fd00::5`):
the port goes in `port`, the login in `username` and `password`. One written as a URL, with an `@` or
with a port is refused by `svolder mqtt set host`. In the file or the variable it leaves MQTT off,
with a warning, and nothing shows the value.

`svolder mqtt` and the TUI's MQTT rows change the key through the daemon when one runs (`mqtt_set`,
the same write and reload `svolder web on` makes), so the MQTT client follows at once, and write the
file themselves, then tell a daemon that reads it to reload, when none runs. The password goes in
the daemon's request and in the file and nowhere else: never an argument of a command (a process's
arguments are readable by every local user), never printed or logged, never read back out by any
client, and masked while it is typed. `config.toml` is created readable by its owner alone (0600); a
file that already exists keeps the mode it has, except that a configuration made group- or
world-readable is narrowed to 0600 when a password is written into it, and the CLI or TUI says so
once (a running daemon reports it in its answer, and logs it). The four digits of a device's
passphrase narrow it the same way; a running daemon then says so in its log only, `svolder add`
without one says so itself, and the TUI and the setup wizard do not.

The web UI and the MCP server have no MQTT settings.

### Home Assistant's broker wants a login

Home Assistant's Mosquitto broker add-on refuses a client that gives no username, and a client that
gives a wrong one: the MQTT client then stays unconnected, and `svolder daemon status` says `not
connected to HOST:PORT: the broker refused the login (check username and password)`.
There is no default username. To give svolder one:

1. In Home Assistant, Settings, People, Users: create a user for svolder (turn on "Can only log in
   from the local network"; it needs no administrator rights). The Mosquitto add-on accepts
   Home Assistant's own users.
2. In Settings, Devices & services, add the MQTT integration against the same broker if it is not
   there yet, so the entities have somewhere to appear.
3. Here, the broker's host and the user: `svolder mqtt set host homeassistant.local`,
   `svolder mqtt set username svolder`, then `svolder mqtt password` (type the user's password), and
   `svolder mqtt on`. In the TUI the same rows are in Settings, Connect. A container sets
   `SVOLDER_MQTT_ENABLED`, `SVOLDER_MQTT_HOST`, `SVOLDER_MQTT_USERNAME` and
   `SVOLDER_MQTT_PASSWORD`.

An MQTT client that cannot get in says so in words, in the TUI's MQTT status row, in `svolder daemon
status` and in a `svolder doctor` row: `connected`; `the broker refused the login (check username
and password)`; `not reachable`; `port 8883 is TLS, which svolder does not speak` (see "A TLS-only
broker" below).

`enabled = true` with no `host`, a `port` outside 1–65535, a `max_volume_db` that is not a finite
number, an empty `base_topic`, and a `base_topic` or `discovery_prefix` that holds a `+` or a `#`
(the MQTT wildcards) or begins or ends with `/` are config errors naming the key, so `svolderd`
refuses to start on them as on any other. A blank `host`, `username`, `password` or `client_id` is
no value at all. The default client id is `svolder-`, the host name and six hex digits that stand
for the socket the daemon serves on — `svolder-myhost-b08577` for `/run/user/1000/svolder.sock` — so
two daemons on one host never present the same id: a broker drops a connection when another client
presents its id, and two daemons sharing one would take the connection from each other every time
either reconnected.

The daemon's log names the id it connects as. `SVOLDER_MQTT_PASSWORD`, when set and not empty, is
the password in place of the file's, so the password need not sit in the file; a password with no
username is not sent (MQTT 3.1.1 carries one only with a username), and the daemon's log says so. A
reload — SIGHUP, or the `reload` request `add` and `remove` send — re-reads the section: the same
section keeps its connection and publishes the device set the file now names, a changed one stops
the MQTT client and starts the one it now describes, and a section taken out stops it.

### Topics

For a device with unit id `U` (its sixteen hex characters) and the default `base_topic`:

- `svolder/bridge/H/availability` — `online` / `offline`, retained, for the bridge of the computer
  whose host name is `H` (lower case, anything but `a-z`, `0-9` and `_` turned into `_`). `offline`
  is the MQTT client's last will, and what a stop publishes. Each computer has its own, so two
  daemons on one broker never overwrite each other's will.
- `svolder/U/availability` — `online` while the daemon holds the device's link, else `offline`,
  retained.
- `svolder/U/state` — one retained JSON object with a key per control (the profile's key: `volume`,
  `mute`, `input`, `balance`, …) in human units — volume in dB, balance in steps from centre (`0`
  centred, below 0 to the left, above to the right: -63 to 63 on a DAC), toggles `"ON"`/`"OFF"`,
  selects by their label — published when something changes, at most every 100 ms. A control the
  device has not reported yet is left out. A device with a tone control also carries `eq_preset`,
  `eq_loudness` and `eq_band_<b>_gain`, `eq_band_<b>_frequency` and `eq_band_<b>_q` for each band
  `b` (see "The tone control" below).
- `svolder/U/meters` — a JSON object of the scaled meters (`meter_1` …), each a whole percentage of
  its meter's scale, and 0 while the meters are switched off or the amp is in standby or warming up,
  not retained, at most once a second, for a device whose meters stream. A meter without a scale
  keeps its raw reading.
- `svolder/U/signal/state` and `svolder/U/signal/attributes` — the signal strength in dBm as a
  plain number, and its attributes as JSON, `{"source":"advert","heard_at":"2026-10-25T12:34:56Z"}`:
  where it was measured (`advert`, or `live`) and when the daemon heard it, in UTC. Retained, and
  published again when the strength, the source or the time changes. Nothing is published while no
  signal is known.
- `svolder/U/firmware/state` and `svolder/U/dsp_firmware/state` — the main and the DSP firmware
  build the device reported, each a plain number (`3`), retained, published once the device has
  reported it.
- `svolder/U/<key>/set` — the command topics, subscribed to only with `commands = true`: one per
  writable control, one per tone-control entity, and the buttons': `volume_up`, `volume_down` and
  `identify`.
- `homeassistant/<component>/svolder_U/<key>/config` — one retained discovery config per control,
  one per tone-control entity, one for the link, the diagnostic sensors and, with
  `commands = true`, the volume's two buttons and the identify button.

### Watching it

`mosquitto_sub` (in Debian's and Ubuntu's `mosquitto-clients`) prints what the broker holds and then
everything published after, one `topic payload` line each. Against a broker on this machine, with a
daemon holding one device — the `gungnir` of the configuration file above, a Gungnir 2 — its lines
include the MQTT client's and the device's availability and the device's state:

```
$ mosquitto_sub -h 127.0.0.1 -t 'svolder/#' -t 'homeassistant/#' -v
svolder/bridge/reframe/availability online
svolder/0102030405060708/availability online
svolder/0102030405060708/state {"balance":0,"eq_mode":"flat","input":"USB 1","mute":"OFF","nos":"OFF","phase":"OFF","sample_rate":"48 kHz","spdif_locked":"OFF","usb1_connected":"ON","usb2_connected":"OFF","volume":-26.089}
```

The state lines in this section leave out the tone-control keys (`eq_preset`, `eq_loudness` and the
`eq_band_…` ones, which sort among the others) for length; see "The tone control" below. Among the
retained messages, in whatever order the broker keeps them, are the thirty-two discovery configs a
Gungnir 2 announces read-only, twelve for its controls and the link, seventeen for the tone control
and three diagnostic sensors (three more with `commands = true`: the volume's two buttons and the
identify button). The twelve are: `homeassistant/sensor/svolder_0102030405060708/volume/config` and
its like for `balance`, `input`, `eq_mode` and `sample_rate`, and
`homeassistant/binary_sensor/…/config` for `mute`, `nos`, `phase`, `usb1_connected`,
`usb2_connected`, `spdif_locked` and `link`; the seventeen are sensors, listed under "The tone
control"; the three are `signal`, `firmware` and `dsp_firmware`, under "Signal, firmware and
Identify".

Each is one JSON object: the entity's `name` and `unique_id` (`svolder_0102030405060708_volume`),
the state topic and a `value_template` that reads its key out of the state (`{{ value_json.volume
}}`), both availability topics with `availability_mode` `all` (the link's names the MQTT client's
alone, and reads the device's availability as its state), a `device` block — the configured name,
`Schiit Audio`, the profile's model, the firmware build — and an `origin` block naming svolder and
its version. A change the device confirms — from the TUI, `svolder set`, or the device's own knob —
is a new `svolder/0102030405060708/state` line within moments. Stopping the daemon prints `offline`
for the device and then for the MQTT client; a daemon killed outright prints the bridge's `offline`
alone, the broker's last will for it.

### In Home Assistant

With Home Assistant's MQTT integration set up against the same broker (Settings → Devices & services
→ MQTT), each configured device appears as one Home Assistant device — its configured name,
`Schiit Audio` as the manufacturer, the profile's model, its firmware build as the software version
— holding one entity per control: a sensor for each level (volume and balance, volume in dB), a
binary sensor for each toggle (mute, NOS, phase), a sensor for each select (input, filter, the
tone-control mode) reading its label, a sensor for each numeric readout (the sample rate), a binary
sensor for each boolean readout (USB 1 / 2 connected, S/PDIF locked), a problem binary sensor for
each fault, a measurement sensor per meter (in `%` for a scaled one), a `Link` connectivity binary
sensor for the device's link, and the diagnostics of "Signal, firmware and Identify" below.

Home Assistant's MQTT integration has no media player, which is why a device is a set of entities.
Every entity but the link is unavailable while either the MQTT client or its device is offline. A
device with a tone control also gets the preset, the loudness strength and every band's gain,
frequency and Q (see "The tone control"). Nothing in the firmware-update family or the passphrase
function can be written or commanded, and the only things published from that family are the two
version readings (the `Firmware` and `DSP firmware` sensors of "Signal, firmware and Identify"),
read-only. The ten keys `link`, `signal`, `firmware`, `dsp_firmware`, `identify`, `volume_up`,
`volume_down`, `eq_mode`, `eq_preset` and `eq_loudness` belong to the MQTT client's own entities, so
a profile file whose control takes one fails to load, naming the key.

A device taken out of the configuration has its discovery configs, its state and its availability
cleared at the next reload, so its entities leave Home Assistant. A discovery config the broker
holds under one of the daemon's devices that no control announces now — a read-only sensor left by a
run before `commands` was switched on, say — is cleared as the MQTT client connects, so one control
is never two entities.

`contrib/home-assistant/` in the source tree has the broker and login steps, a dashboard to paste
into Home Assistant's raw configuration editor, the entity names a Gungnir 2 gets, and a recorder
exclusion for streaming meters.

### Signal, firmware and Identify

Up to three sensors sit under the device's Diagnostic heading in Home Assistant (`entity_category:
diagnostic`): `Signal` for every device, and each firmware sensor only for a device whose profile
has the session ask for that build (its `firmware_subsystems` lists 1 for `Firmware`, 2 for
`DSP firmware`: a Gungnir 2 has both, a Mimir only `Firmware`, a Freya neither):

- `Signal` (`sensor.gungnir_signal`) — device class `signal_strength`, in `dBm`, a measurement. Its
  attributes say where the strength was measured, `source` (`advert` for the advertisement the
  daemon heard before the link; `live` when the link itself gave it, which a BlueZ daemon never
  does for an unprivileged user) and `heard_at`, an RFC 3339 time in UTC. The strength is kept,
  with its own source and time, while the link is down. The sensor reads unknown until a strength
  is known, and unavailable while the device is, like every other entity of the device.
- `Firmware` (`sensor.gungnir_firmware`) and `DSP firmware` (`sensor.gungnir_dsp_firmware`) — the
  build numbers the device reports for its main controller and for its DSP, read from the device
  itself and not from its advertisement (the device's software version in Home Assistant stays the
  advertised build). A sensor reads unknown until the device has reported its build, and stays so
  for a device that never reports one.

With `commands = true` the device also has an `Identify` button (`button.gungnir_identify`, in Home
Assistant's Configuration group), except for a device whose profile offers no identify, the Mesh
Card. A press publishes `PRESS` on `svolder/U/identify/set`, and the daemon asks the unit to show
itself, as `svolder identify` does. The unit answers at most once every two seconds, so a press
inside that gap sends nothing. A button has no state, so the answer is in the daemon's log: `mqtt:
gungnir: identify sent`, or `identify not sent: one went out within the last two seconds`, or the
reason when the device is down. Anything but `PRESS` on that topic is dropped. Read-only, the button
is not offered, since a press would be a command.

### Commands

The MQTT client is read-only unless `commands = true`: it publishes and never subscribes to a
command topic. Remote control of a DAC's volume over the network is opt-in for the volume-safety
reasons LEGAL.md gives. With `commands = true`, the level entities are sliders (`number`, with the
control's minimum, maximum and step), the toggles are switches and the selects are selects, and each
writes to its own `svolder/U/<key>/set` topic:

- a level takes a number in its own units, snapped to the nearest step the device has: `-20` for the
  volume in dB, `0` for a centred balance;
- a toggle takes `ON` or `OFF`;
- a select takes one of its labels, `Coaxial` say, and the tone-control mode `flat`, `eq` or
  `loudness`;
- the tone control's preset, loudness strength and bands take what "The tone control" below says;
- the topics of the `Volume up` and `Volume down` buttons take `PRESS` (see "Stepping the volume");
- the `Identify` button's topic takes `PRESS` (see "Signal, firmware and Identify").

A command is acted on only as it is published: one someone published retained, which the broker
hands to the MQTT client's subscription on every connect, is never written to the device, and the
daemon's log says so once per topic — the message itself is left on the broker, since it is not the
bridge's to clear. Each command goes through the daemon's own set path — the one `svolder set`
takes, with its validation and its refusal of every protected function id — so nothing reaches the
device that `svolder set` would refuse; anything else is logged and dropped. A burst on one topic —
a slider dragged in Home Assistant — coalesces: one write per control is in flight at a time, and
the latest value is the one sent next.

Commands that arrive faster than they are carried out never queue up without end. A slot's pick
replaces the one waiting; of the tube amount and the loudness strength only the newest value waits;
an identify press while one is still out is dropped; and presses of the volume's buttons that wait
are added up and go out as one. Commands to the computer take their place as they arrive, among what
the other front ends ask for, and so do scene recalls and saves. Past eight switches and selects, or
eight scenes, still unanswered, the next ones wait: one per control or scene, the newest, and 64 at
most, past which the oldest is dropped and the daemon's log names it. A command longer than 4096
bytes is dropped unread.

No message goes over 256 KiB either way. A longer one of svolder's own (a list of thousands of
scenes) is not published, and the daemon's log names its topic. A longer one from the broker ends
the connection; the MQTT client then comes back without its discovery subscription, which only
serves to clear old entries.

When a second one in a row ends the connection, which is what a retained message on a command topic
does, the MQTT client takes no more commands: it no longer subscribes to the command topics, and
every entity that takes commands shows unavailable in Home Assistant (with discovery on, they then
depend on `B/bridge/H/commands` as well, which says `offline`). Sensors and the state topics go on
as before. The daemon's log says so once, and `svolder daemon status` and `svolder doctor` say why.
To take commands again, remove the retained message on the broker (it is on a topic ending in `/set`
under your base topic; its exact name is not known, since the message is never read), then restart
svolderd, or change something in `[mqtt]` and reload: that also clears `B/bridge/H/commands`. A
single such message, or two with a connection lost for another reason between them, changes nothing.

Commands for different controls reach the device in the order they arrive, and a command that has to
wait for the one in flight on its control is not overtaken by a later command for another control: a
volume and an input published after it are written in that order, even while an earlier volume is
still in flight, and a newer slider value takes the place of the one it replaces in that order.
Three things are exceptions. A `mute ON` and a power `OFF` go ahead of the commands that wait, but
for one that switches the mute, the power or a gain, and the power `OFF` lets one that lowers the
volume go first and drops the raises of the volume that wait; a power `ON` then goes ahead of what
that `OFF` went ahead of. A preset recall can start ahead of a command waiting on another control.
And just after the device is switched on, or on a new link, a lower volume waits until the device
has said where its volume is: a mute, a balance or an input published after it goes out before it,
while a `mute OFF`, a higher gain or a power-on goes out behind it.
Above three quarters of its range the volume climbs rather than jumps, as the TUI's bar does: from
below three quarters, a command above it writes three quarters of the range at once — at most that,
for a volume the daemon has not read yet — and then climbs; from above it nothing is written at once
and the climb starts from the reading.

The climb is a raw step at a time, a tenth of the range a second, so a slider dragged to the top
takes about 2.5 s from there. A newer command steers the climb, one below where it has reached lands
at once, and a write from any other front end, a mute, a power-off, the knob or a lost link ends it.
`max_volume_db` applies first, so a climb never passes the cap. While a device reports its output
muted or off, a glide does not climb (it lands its first step); on a Lyr 5 a muted headphone output
ends the climb even when the pre-out is in use.

While a preset recall from Home Assistant or the MCP server runs, the tone-control writes every
front end sends wait for it to finish: a TUI band drag or an `svolder eq set` during a Home
Assistant recall goes out after it. With `max_volume_db` set, the slider still reaches the device's
maximum — the device's volume moves by its own knob and every other front end too, and Home
Assistant ignores a state beyond a `number`'s range — and a volume command above `max_volume_db`, or
one whose nearest step lies above it, is set to the cap: the step at or below it, which the daemon's
log says (a cap below every step of the device, which no step is at or below, sends the quietest
step instead, and the log says so):

```
svolderd: mqtt: gungnir: volume -5 dB capped at max_volume_db, -10 dB
```

With `commands = true` the volume's config moves to
`homeassistant/number/svolder_0102030405060708/volume/config` and gains a `command_topic`,
`svolder/0102030405060708/volume/set`, a `min` of -96.33, a `max` of 0.0 — the device's own maximum,
`max_volume_db` or not — a `step` of 0.334 and `mode` `slider`. A command published on that topic —
`mosquitto_pub -h 127.0.0.1 -t svolder/0102030405060708/volume/set -m -20` — is followed by the
state it left the device in, as the `mosquitto_sub` above prints them:

```
svolder/0102030405060708/volume/set -20
svolder/0102030405060708/state {"balance":0,"eq_mode":"flat","input":"USB 1","mute":"OFF","nos":"OFF","phase":"OFF","sample_rate":"48 kHz","spdif_locked":"OFF","usb1_connected":"ON","usb2_connected":"OFF","volume":-20.069}
```

### Stepping the volume

With `commands = true` a device with a volume also has two buttons beside its slider, `Volume up`
and `Volume down` (`button.gungnir_volume_up` and `button.gungnir_volume_down`), for a remote or an
automation that has no level to send. A press publishes `PRESS` on `svolder/U/volume_up/set` or
`svolder/U/volume_down/set`, and moves the volume by one step of the device. Anything else on those
topics is dropped, and so is a retained press. Read-only, the buttons are not offered.

- **Where a press goes from.** From where the volume is heading: a slider's level still on its way
  counts, whoever sent it, and so does a knob turned meanwhile. A change that was sent without
  waiting for its answer, as the terminal sends its own, and a `svolder set` to above three quarters
  of the range count once the device has reported them. Presses add up, so three quick ones are
  three steps. The last thing asked wins: a level another front end asks for while presses still
  wait takes their place.
- **Above three quarters of the range** presses up climb, at the pace of every other raise. A press
  up during a climb moves its target one step on, and a press down ends the climb one step below
  where the volume is. On a device that walks to its volume a step at a time, such as the Kara, a
  press down does the same in the middle of any way up that has more than two steps to go.
- **`max_volume_db`.** A press up goes no further than the cap, and the daemon's log says so:
  `gungnir: a press up over mqtt went no further than max_volume_db`, once for a run of presses. A
  press down always goes; from above the cap, where the device's knob can put the volume, it lands
  on the cap, as a slider's level does.
- **Before the device has said where its volume is**, just after a new link, a press writes
  nothing: the daemon asks the device for its volume, the log says `no current value for volume`,
  and the next press works.

### The tone control

A device whose profile has a tone control (the one the TUI's tone-control screen edits) announces,
besides `eq_mode`, one `eq_preset` entity, one `eq_loudness` and three entities for each of its
bands. A Gungnir 2 has five bands, so these are seventeen entities; a three-band device has eleven.
A profile without a tone control has none. With `commands = true` they are a `select` and `number`s,
and read-only they are all `sensor`s that show the same state:

| Key | Name | Unit | Bounds | Step | Mode |
|---|---|---|---|---|---|
| `eq_preset` | EQ preset | | the presets that fit the device, then `custom` | | select |
| `eq_loudness` | Loudness strength | | 0 to 127 | 1 | slider |
| `eq_band_<b>_gain` | Band b gain | `dB` | the band's lowest to highest gain (-20 to 6 on a Gungnir 2) | the finest step between two gains (0.204) | slider |
| `eq_band_<b>_frequency` | Band b frequency | `Hz` | the band's own window (band 2 of a Gungnir 2: 81.961 to 311.957) | 1 | box |
| `eq_band_<b>_q` | Band b Q | | the band's Q range (0.5 to 8) | 0.01 | box |

The unique ids are `svolder_U_<key>`, and every entity carries the same availability, device and
origin blocks as the others. The state holds each band parameter in those units, rounded to three
decimals, and the loudness strength as its number from 0 to 127; a parameter the device has not
reported yet is left out. The loudness strength is what the tone-control screen's loudness row sets;
it applies in `loudness` mode.

A band command is a number in the entity's unit, converted and snapped to the nearest step the band
has exactly as `svolder eq set` does: a value outside the band's window or the device's range is set
to its nearest end rather than refused, and a payload that is not a finite number, like `loud`, or a
frequency of 0 or below (the log names the band's window), is logged and dropped. A loudness command
is a number from 0 to 127, rounded to a whole step; one outside that range is dropped.
`max_volume_db` caps the volume alone: it does not apply to the tone control, and an EQ boost can
make the output louder than the volume says.

A tone control in `flat` mode is the device's bypass, under which no band applies, so a band command
the device takes while the tone control reads `flat` is followed by a write of the mode `eq`, as the
TUI's band edits are, and the log says `switching to EQ`. The mode goes after the band, so the curve
is whole when the device applies it; a burst of band commands does not queue a mode write per band.

In `loudness` mode, and before the device has reported its mode, the mode is left alone, and so it
is when the band command is refused or a preset recall follows it (the recall writes its own mode).
A band command sent while a recall runs waits for it, and the mode the recall left decides. A mode
command sent after a band wins over that band's switch, so a command for `flat` that comes after the
band leaves the tone control in `flat`; a Home Assistant scene that sets `eq_mode: flat` together
with changed band values sends them in no fixed order, so it can end in `eq`. `svolder eq set`
leaves the mode alone.

The preset select offers the presets that fit the device, in the order the TUI's preset list shows
them — the built-ins, then the `[[preset]]` blocks of `config.toml` with the same band count — and
`custom` last. Its state is chosen in this order:

1. the preset last recalled on that device by any front end, while the device still matches it;
2. else the first preset of the list that the device matches, as `svolder eq show` decides it;
3. else `custom`.

Until the device has reported its mode and every band parameter, the state has no `eq_preset`. A
command for a preset recalls it as `svolder eq load` and the MCP server's `load_preset` do: the
writes it takes are planned from the device's current readings and sent one after the other through
the daemon's own path, as one write under `eq_preset`, so a burst of selections ends on the latest.

A value the plan has to move to a step the device has is logged, `svolderd: mqtt: gungnir: preset
HD650 warm: band 5 frequency 22000 Hz clamped to 19497 Hz` say, and a recall that fails partway is
logged with how many of its writes went through. A command of `custom`, or of a name that is not in
the list (matched without regard to case or the blanks round it), is logged and dropped; a preset
the file names `custom` is left out of the options for the same reason.

A preset saved from the TUI's preset list (`n`, `u`, `c`, `x`) or by `svolder eq save`, `rename` or
`delete` reaches Home Assistant without a restart: after writing the file, each asks a running
daemon to reload, but only when that daemon's `version` reply names the same configuration file, and
says nothing where there is no daemon, where it reads another file, or where the reload fails. A
direct session has no daemon to tell. On a reload the MQTT client announces the select's discovery
config again with the new options, and publishes the device's state. A preset written by hand, or by
a front end that does not send the reload, is offered at the next reload or restart.

While a preset is being recalled, or waiting for a tone-control write already in flight, a band,
loudness or mode command for the same device is held and sent after the recall finishes (the latest
one per entity). A change held before a later preset pick is dropped by that pick when the pick
rewrites it: a preset rewrites every band parameter and the mode, and the loudness strength only
when it is in Loudness mode. A change held after the pick goes out after it. The device so ends on
what was last asked for, so a script that picks a preset and then sets a band ends on its band. A
preset picked while one of those writes is in flight waits for it, then plans from the readings it
left; a later pick replaces one that has not started yet. Volume, mute and the other controls are
never held.

### A Loki Max's presets

A Loki Max has no tone control, so it has no `eq_mode`, `eq_loudness` or `eq_band_*` entities. Its
six bands are the controls `band1` to `band6`, and its presets are one more `eq_preset` entity,
named Preset: a `select` with `commands = true` (a `sensor` read-only) whose options are `Preset 1`,
`Preset 2`, `Preset 3`, the five built-in settings (`Flat`, `Bass Boost`, `Treble Boost`, `Smiley`,
`Loudness`) and `custom` last. Its state is the built-in setting the six bands read, `custom` when
they match none, and absent until every band has been read. A slot is never the state, because the
device does not say which slot it was last set from.

A pick of a slot recalls it, and the device reports its bands, which the state then follows. A pick
of a built-in setting writes the bands it changes as one batch, cuts before boosts. The MQTT client
asks about neither, as it asks about no band write. A command of `custom`, of a slot the device does
not have, or of a save is logged and dropped, and so is a command on the topic of `recall` or
`save`: saving to a slot is not offered. A retained command is never acted on.

### The computer's EQ

One more Home Assistant device per computer, named by its host name (`reframe` below, from
`/proc/sys/kernel/hostname`, or `localhost` when that is empty), carries the computer's EQ,
loudness, crossfeed, tube stage and virtual speakers, and two read-only sensors of what its path
does to the sound (below); nothing else of the computer: no volume, no mute and no points. Its
identifier is
`svolder_computer_H` with `H` the host name as above (lower case, every other sign `_`: `my-desk`
is `my_desk`), its manufacturer `svolder` and its model `Computer`, and every DAC and amp a daemon
serves is a device `via_device` of its computer's. The computer's topics start `svolder/computer_H`,
its discovery topics `homeassistant/<component>/svolder_computer_H`, and
its unique ids `svolder_computer_H_`, so two computers on one broker share none.

The host name is the computer's identity: a container without host networking has the container's
id for a host name, which changes each time it is created, so give it a `hostname:` (the computer's
name) or each new container is a new Home Assistant device. After a computer is renamed, delete its
old device in Home Assistant, which also clears what the old name left retained.

**Upgrading:** the entity ids now start with the host name (`switch.reframe_eq`, not
`switch.this_computer_eq`). On its first start a daemon clears the old `This computer` discovery
topics with empty retained payloads, so Home Assistant keeps no second device; a dashboard,
automation or script that names a `this_computer_*` entity has to be pointed at the new id. The
table below uses `reframe` for the host name.

| Entity | Topics | What |
|---|---|---|
| `switch.reframe_eq` | `B/computer_reframe/computer_eq/state` (`ON`/`OFF`) and `.../set` | the EQ on or off; a `binary_sensor` while `commands` is off |
| `sensor.reframe_eq_preset` | `B/computer_reframe/computer_eq_preset/state` | the preset the points came from, `custom` after a hand edit, empty while the EQ is off |
| `switch.reframe_loudness` | `B/computer_reframe/computer_loudness/state` (`ON`/`OFF`) and `.../set` | [loudness](eq.md#loudness) on or off; a `binary_sensor` while `commands` is off |
| `number.reframe_loudness_strength` | `B/computer_reframe/computer_loudness_strength/state` and `.../set` | the loudness strength in %, with the daemon's own minimum, maximum and step (0 to 100, 5), a slider; a `sensor` while `commands` is off |
| `switch.reframe_bypass` | `B/computer_reframe/computer_bypass/state` (`ON`/`OFF`) and `.../set` | the [bypass](eq.md#bypass): `ON` is every stage off, `OFF` brings back the ones that played; shown only while the daemon serves it; a `binary_sensor` while `commands` is off |
| `sensor.reframe_chain_level`, `sensor.reframe_eq_level`, `sensor.reframe_space_level` | `B/computer_reframe/computer_level_chain/state`, `.../computer_level_eq/state`, `.../computer_level_space/state` | the whole chain's level, the EQ's share and the space stage's, in dB with one decimal (`state_class: measurement`); each is published only when its text changes, and at most once a second (the last value always lands); read-only whatever `commands` says; the Chain level sensor also has attributes on `B/computer_reframe/computer_level_chain/attributes` (`words`, the daemon's words for the chain, empty with no chain; `passthrough`; `untouched`) |
| `switch.reframe_crossfeed` | `B/computer_reframe/computer_crossfeed/state` (`ON`/`OFF`) and `.../set` | [crossfeed](eq.md#crossfeed) on or off; a `binary_sensor` while `commands` is off |
| `select.reframe_crossfeed_preset` | `B/computer_reframe/computer_crossfeed_preset/state` and `.../set` | the model and preset; a `sensor` while `commands` is off |
| `switch.reframe_tube` | `B/computer_reframe/computer_tube/state` (`ON`/`OFF`) and `.../set` | the [tube stage](eq.md#tube-stage) on or off; a `binary_sensor` while `commands` is off |
| `select.reframe_tube_voicing` | `B/computer_reframe/computer_tube_voicing/state` and `.../set` | the voicing: `OTL`, `Hybrid`, `SET` or `Push-pull`; a `sensor` while `commands` is off |
| `number.reframe_tube_amount` | `B/computer_reframe/computer_tube_amount/state` and `.../set` | the voicing's drive in dB, -20 to 30 in steps of 1 (the plugin's own range), a slider; a `sensor` while `commands` is off |
| `switch.reframe_virtual_speakers` | `B/computer_reframe/computer_speakers/state` (`ON`/`OFF`) and `.../set` | [virtual speakers](eq.md#virtual-speakers) on or off; a `binary_sensor` while `commands` is off |
| `select.reframe_virtual_speakers_set` | `B/computer_reframe/computer_speakers_set/state` and `.../set`, attributes on `.../attributes` | the fetched set; a `sensor` while `commands` is off |
| `select.reframe_scene` | `B/computer_reframe/scene/state`, `.../set` and attributes on `.../attributes` | the svolder scene that is on, or `custom`; choosing a scene recalls it; a `sensor` while `commands` is off |
| `text.reframe_scene_save` | `B/computer_reframe/scene_save/set` | type a name to save the sound as it is now under it; none while `commands` is off |
| `sensor.reframe_path` | `B/computer_reframe/computer_path/state`, attributes on `.../attributes` | the path's verdict: `untouched`, `changed`, `not_this_dac`, `other_input`, `unknown`, or `not_read` while there is no route; attributes `words` (a list), `sentence` and `dac` |
| `binary_sensor.reframe_pipewire_config` | `B/computer_reframe/computer_config/state` (`ON`/`OFF`), attributes on `.../attributes` | a problem sensor of the PipeWire config check: `ON` while a line fails; attributes `outcome`, `summary`, `sink`, `limit` and `lines` (`key`, `outcome`, `words`) |

The two path entities are read-only whatever `commands` says, and are announced while host audio is
on. The **Path** sensor says what the computer's sound does before the DAC, judged as the web page
judges it: `not_this_dac` names the sink in its words (the computer plays to another sink than a
configured DAC), `other_input` is a DAC listening to an input the computer does not feed, `unknown`
is something that could not be read, and `not_read` is no route read yet, or a route with no sink.
Its `dac` attribute names the DAC the path was judged with. Home Assistant (like the TUI and the web
page) judges against svolder's DACs only, so another sink is `not_this_dac`; MCP and `svolder host
check` judge the computer's side for any sink and can read `untouched` up to it. The **PipeWire
config** sensor is `ON` (a problem) while a line of the config check fails (the sound is changed
before it leaves the computer), `OFF` while all seven pass, and has no state in Home Assistant,
which shows it as unknown, while the config is not fully read, or not judged: no route, or a sink
that is no configured DAC (another sink, or a DAC that has not connected since svolderd started,
whose profile comes with its first connection). Not judged has `{}` for attributes; a DAC sink that
is not fully read has the full attributes with `outcome` `unread`. Never `off` for what was not
checked. The keys are the ones every JSON surface of svolder uses, and `limit` is what the check
cannot judge. While MQTT is connected and these states are published (discovery on or off) the
daemon reads the route every 30 s for them (one `pw-dump`), and stops when the broker goes. They
never write anything to PipeWire.

`ON` turns the EQ on with the points the daemon keeps; `OFF` removes it and keeps them. With no
points kept yet (nothing applied or edited since the daemon first ran), `ON` leaves the EQ off and
logs a line. A retained command is never acted on. The entities appear while the daemon serves the
computer's controls; when it cannot (for example no `pw-cli`), they say unavailable, and with host
audio off nothing is announced. When the daemon cannot tell whether the chain runs, the switch
reports the state the daemon saved, which is what it last applied.

The two loudness entities are announced only while the daemon serves loudness; an older daemon
has none. The strength is told while loudness is off too, as what it will play when turned on. A
strength past the range is held to it by the daemon (250 becomes 100, snapped to its step); only a
number that is not finite is refused, and a refusal is logged. The reference, the volume and the
readout are no entities. A retained command is never acted on.

The crossfeed select's options are the daemon's own table, so they follow it: `Bauer · Jan Meier`,
`Bauer · Chu Moy`, `Bauer · bs2b default`, `Linkwitz`, `Meier · Default`, `Meier · Rockbox`,
`Mid/Side bass` (a model with one preset shows the model alone), and `Custom`. `Custom` is in the
list because it is a state the entity reports after a hand edit; choosing it is no command and
changes nothing (the select goes on showing the state topic's value). Choosing a preset sets the
model and preset and leaves crossfeed on or off as it was. A reset that turns crossfeed off (a
restart, a change of output, a chain restart, a graceful stop) shows as the switch going `OFF`, with
no entity of its own. The entities are announced only while host audio is on, and they are as
available as the computer's other entities. When crossfeed cannot be changed (the view's
`unavailable` reason: a chain from an older svolder, a held curve) or the daemon refuses a change,
the entities stay online and the command is dropped with a log line naming the reason. A retained
command is never acted on.

The tube stage's three entities are announced while the computer's EQ controller runs, as the
crossfeed's are; with the controller unavailable they are not announced. The voicing and the drive
are told while the stage is off too, as what it plays when turned on, the drive as the shortest
text of the number (`2.3`, not `2.299999952316284`). A voicing the select does not list and a drive
that is not a number are dropped with a log line; a drive outside -20 to 30 reaches the daemon,
which refuses it in words (nothing is clamped), and a refusal is logged. Every command is one
per-field change, so it never undoes what another front set. A retained command is never acted on.
The other knobs, the load and the imperfections have no entity: they are the other fronts'. Home
Assistant is your own hand: unlike an assistant over MCP, it is never asked a question before it
raises the drive.

The virtual speakers' two entities are announced only while the daemon serves the speakers. The
select's options are the fetched sets, each as `<label> · With room · BRIR` or `<label> · No room ·
HRTF` (a label two sets share gets ` (<id>)` after it); it reads unknown (payload `None`, and its
attributes `{}`) while no fetched set is chosen. Its attributes carry the chosen set's `set`,
`room`, `term`, `licence`, `credit`, `source_url`, `angles`, `loudness_db` and `cut`. Choosing a set
picks it, with one filter-chain rebuild while they play, and does **not** turn the speakers on; `ON`
with no set chosen is dropped with a log line. Nothing is fetched, imported or forgotten from Home
Assistant. The speakers and crossfeed are one choice: `ON` on one turns the other off, so the
crossfeed switch goes `OFF` when the speakers go on, and the speakers' switch goes `OFF` when the
crossfeed turns on. A reset (a restart, a change of output, a chain restart, a graceful stop, a
missing set) shows as the switch going `OFF`.

### Scenes

The computer's device also carries the scenes ([the glossary](../glossary.md) says what a scene is;
the daemon keeps them, and the TUI, the web page, the CLI and the MCP tools use the same ones).
These two entities are announced whenever the MQTT client runs, with or without a host EQ, so the
computer's device always exists and every DAC is `via_device` of it. Unlike a Home Assistant scene,
an svolder scene sets the sound of the computer and of each device at once. No volume, gain, mute or
power is saved or recalled.

The **Scene** select lists the scene names, in the order of the config, and `custom`. Its state is
the scene that is on, or `custom` when none is; while the daemon has not yet read which scene is on
(a device is still reading a setting), the state stays as it was last published, so a reconnect
never flips it to `custom`. Choosing a name recalls that scene, and choosing `custom` does nothing
(it is a state, as in the crossfeed select). While `commands` is off the select is a `sensor`. The
**Scene save** text saves the sound as it is now under the name typed (1 to 40 characters); a name
that is taken is refused in the daemon's words, which land in the `saved` attribute, since the save
never replaces a scene. A save sent right after a recall waits until the recall is done, 5 seconds at
most, and is refused if another scene is recalled meanwhile. Rename and delete are not on Home
Assistant: use the TUI, the web page, the CLI or the MCP tools. A name of 40 characters with blanks
round it is refused by Home Assistant, which counts the text untrimmed, though the daemon would trim
it.

The select's attributes (`.../attributes`) carry `scenes` (each with its `name` and `parts`, each
part a `who`, the word `computer` or the device's name, and whether it is `present` to be recalled),
`known` (false while which scene is on is not settled), `recalled` (the scene last recalled, or
null), and, once there has been one, `outcome` and `saved`. `outcome` is the last recall made
through Home Assistant: `{name, parts, seq}` with each part's `who`, `status` (`done`, `partial`,
`left` or `failed`) and `notes`, or `{name, error, seq}` when the daemon refused it. `saved` is the
last save made through the text: `{name, seq}`, or `{name, error, seq}` when refused. `seq` rises
with every answer, so a repeated answer still changes the attributes. No path of this computer goes
to the broker: when the configuration file is the trouble, or the words would name a path, `error`
(or the note) is a fixed sentence, and the daemon's log says the whole of it. A recall from another front
end changes `recalled` and the state but not `outcome`, and `outcome` and `saved` are forgotten when
the daemon restarts.

A recall that would play one preset on a device and on the computer at once is a question the select
cannot answer: nothing changes, the daemon's question is logged and goes in `outcome` as its
`error`; recall that scene from the TUI, the web page, the CLI or the MCP tools. A retained command
is never acted on. A scene saved with crossfeed or virtual speakers on reads as no scene (`custom`)
after a daemon restart, since those never stay on across one. `contrib/home-assistant/README.md`
describes a dashboard strategy that builds one page per computer, with a scenes card that reads
these attributes (its section "One page per computer").

### The connection

The daemon connects when it starts and whenever the connection drops, waiting 2 s after a failure
and doubling the wait each time up to 60 s; the first connect and every reconnect subscribe to the
command topics if commands are on and to the discovery topic, and, once the broker has answered
every subscription (at most 10 s; the log warns of each one that stays unanswered), publish
`online`, every discovery config and every device's state and availability again. `svolder daemon
status` names where it stands, on the line after the daemon's own: `mqtt: off`; `mqtt: connecting to
HOST:PORT` while an attempt is under way, and `mqtt: connecting to HOST:PORT (retry in N s)` while
it waits between attempts; `mqtt: not connected to HOST:PORT: WHY (retry in N s)` once an attempt
has failed in a way with words (the login refused, nothing answering, a TLS port); or `mqtt:
connected to HOST:PORT (read-only)` or `(commands on)` (see ["daemon
status"](daemon.md#daemon-status)), and in place of those words why it takes no commands when a
message too long to read keeps coming back. A broker that answers the connect with "bad user name or
password" or "not authorized" is a refused login; one that does not answer at all, or whose name
does not resolve, is not reachable; and one that accepts the connection and drops it on port 8883 is
a TLS listener spoken to in plain text.

The daemon's log names the broker and the client id once, as the MQTT client starts — `mqtt:
connecting to HOST:PORT as ID, read-only` or `taking commands` — then says `mqtt: connected to
HOST:PORT` on every connect, and the reason each time the broker could not be reached: once at the
default level, and at `debug` for every attempt after that fails the same way. A subscription the
broker refuses — an ACL that denies the command topics, say — is logged at warn, naming the filter.
The daemon's stop — `svolder daemon stop`, the `stop` request, SIGTERM or SIGINT — publishes
`offline` for every device and for the MQTT client before it disconnects; a daemon killed outright
leaves the broker to publish the MQTT client's last will.

### A TLS-only broker

The username and password travel in the clear, which suits a broker on the same host or on a trusted
LAN (Home Assistant's Mosquitto add-on listens on plain port 1883 with a login by default), and the
broker needs a plaintext listener. For a broker that accepts only TLS (usually port 8883), a local
TLS client carries the connection: svolder connects to a port on 127.0.0.1 and the client to the
broker. With stunnel, `/etc/stunnel/mqtt.conf`:

```
[mqtt]
client = yes
accept = 127.0.0.1:1884
connect = broker.example:8883
verifyChain = yes
CAfile = /etc/ssl/certs/ca-certificates.crt
checkHost = broker.example
```

and `host = "127.0.0.1"`, `port = 1884` in `config.toml`'s `[mqtt]`.

### Two computers on one broker

Each computer is its own Home Assistant device with its own topics and ids (above). A DAC that two
daemons both serve has the same unit id for both, so it is one device that shows under whichever
daemon announced it last.
