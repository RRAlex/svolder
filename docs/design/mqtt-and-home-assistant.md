<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# MQTT and Home Assistant

The daemon can publish every device it holds to an MQTT broker, announced so that Home Assistant
creates an entity for each control with no YAML, and, when the owner allows it, take commands back.
This page is how the bridge is built, how a profile becomes entities, and the decisions that keep a
network front end from becoming a way to hurt a speaker. The map's [crate
table](../architecture.md#the-crates) places `svolder-mqtt`; the writer every command goes through
is in [daemon.md](daemon.md); the settings and the entity table a user needs are in the [MQTT
reference](../usage/mqtt.md) and `contrib/home-assistant/README.md`.

## Two halves

**`svolder-mqtt` is pure, apart from one client.** `topics.rs` names every topic, `payload.rs`
builds the state and meter JSON, `discovery.rs` and `eq.rs` build the discovery configs,
`command.rs` and `eq.rs` parse a command payload, and `client.rs` is the one thing that touches a
network: a `rumqttc` event loop over plain TCP. None of the pure parts reads a clock or a socket, so
each is tested with fixtures and golden files (`crates/svolder-mqtt/tests/discovery_goldens.rs`,
`tests/goldens/`).

**`bins/svolderd/src/mqtt_bridge.rs` is the daemon's side.** One task, `Bridge`, started and
stopped by the daemon's reload through a slot (`Daemon::bridge_to`), reads each device only
through its actor's `Feed` and writes only through the device's `Writer` as `Origin::Mqtt`. It never
touches a `Session`.

## What is published

For a device with unit id `U` (sixteen hex characters) and base topic `B` (`topics.rs`):

- `B/bridge/H/availability`: `online` or `offline`, retained, with `offline` as the connection's
  last will. `H` is the computer's host name made safe for ids (below), so two computers on one
  broker share no availability topic.
- `B/U/availability`: `online` while the daemon holds the device's link, retained.
- `B/U/state`: one retained JSON object with a key per exposed control (`payload::state`), in the
  units every other front end shows: volume in dB, toggles `ON` or `OFF`, selects and readouts by
  their label. A control nothing has reported is left out, never guessed. A burst of readings is one
  publish, at most every `STATE_EVERY` (100 ms).
- `B/U/signal/state`, `B/U/signal/attributes`, `B/U/firmware/state`, `B/U/dsp_firmware/state`: the
  diagnostics, retained, each its own plain text or JSON and each published only when its payload
  differs from the last one (`publish_diagnostics`, `mqtt_bridge/state.rs`). They are not in
  `state`, because none is a profile control; see "Diagnostics" below.
- `B/U/meters`: the meters (`payload::meters`), not retained, at most every `METERS_EVERY` (1 s). A
  meter with a scale is a whole percentage of it, and 0 while the amp's meters are off.
- `B/U/<key>/set`: where a command arrives; subscribed only with `commands = true`.
- Discovery: one retained config per entity at `<prefix>/<component>/svolder_<U>/<key>/config`,
  unless the prefix is empty, which turns discovery off. A device is one Home Assistant device
  holding one entity per control, a connectivity entity for the link, the diagnostics and, with
  commands, the identify button.

### From profile to entity

`exposed_controls` (`crates/svolder-mqtt/src/discovery.rs`) is the list of what a device exposes:
every profile control whose function id is of the `Normal` class, in profile order, with the
tone-control mode appended as a select. `component_for` maps a kind to a Home Assistant platform:
with commands on, a level is a `number` (a slider whose bounds and step come from `units::bounds`),
a toggle a `switch`, a select a `select`; without commands they are a `sensor` or `binary_sensor`,
which is what makes read-only the default. A meter or readout is a sensor, a boolean readout a
binary sensor, a fault a binary sensor. So a control added to a profile appears in Home Assistant
with no Rust: this list is the one the bridge also publishes from.

The tone control is not a profile control per band, so `eq.rs` models it separately: a preset select
(`eq_preset`, offering the presets that fit the device and `custom` last), the loudness strength
(`eq_loudness`) and, per band, `eq_band_<b>_gain|frequency|q`. The select's state is `preset_state`,
the same `on` rule the other front ends use. See
[tone-control-and-presets.md](tone-control-and-presets.md). A device with presets of its own and no
tone control (a Loki Max) gets one select on the same key, `device_presets.rs`: its slots, its
built-in settings and `custom`. It reuses `eq_preset` because the key is already reserved, so no
profile can clash with it, and a dashboard finds the preset select under one key on every device. Its
state is the built-in setting the bands read, `custom` otherwise, and none until every band is read;
a slot is never the state, since the device does not say.

### Diagnostics

Four entities are not controls and are not in `exposed_controls`, so its function-class guard is
untouched: the `signal` sensor, the `firmware` and `dsp_firmware` sensors, and the `identify`
button. `diagnostic_entries` (`discovery.rs`) builds the signal sensor for every device, each
firmware sensor only where the profile's `firmware_subsystems` holds 1 (`firmware`) or 2
(`dsp_firmware`), and the button only with `commands` and a profile whose `identify` is true, and
`payload.rs` holds their pure parts: the strength as text, the attributes JSON and
`rfc3339_utc`, which words a unix-millisecond stamp without a date library.

The signal comes from the device's feed (`Feed::signal`, set where the actor takes in an
advertisement a listen heard) so the bridge still reads the device only through its feed. It is
published as two retained topics, the attributes before the strength so a sensor that updates has
fresh attributes. With no signal known nothing is published and Home Assistant shows the sensor as
unknown; a device that is down is `unavailable` through the availability every entity has, and its
last strength, source and stamp are kept as the daemon holds them (a `live` one never refreshed
once the link is gone, so its age is honest). The firmware builds are ordinary readings, functions
`210.2.1` and `210.2.2`, read from the feed's readings when the device has reported them. Neither
is the `sw_version` of the `device` block, which stays the advertised build.

The ten keys the bridge's own entities take (`link`, `signal`, `firmware`, `dsp_firmware`,
`identify`, `volume_up`, `volume_down`, and the tone control's `eq_mode`, `eq_preset` and
`eq_loudness`) are `RESERVED_KEYS` in `svolder-profiles` (`registry.rs`): the loader refuses a
profile control with one, naming the key, so a control can neither replace an entity, duplicate its
unique id nor have its commands swallowed by a button's topic. A test in `discovery/tests.rs` holds
the discovery constants and that list equal.

The identify button exists only with `commands` and a profile that offers identify, which makes
identify a write wherever a write gate exists (the web page, MCP's `writes`, MQTT's `commands`): one
rule, no special case. A press is the payload `PRESS` on `B/U/identify/set`; `BridgeTask::command`
recognises the key before the profile lookup, since the button is not a control, drops anything
else, and hands `Command::Identify` to the device's writer as `Origin::Mqtt`. The two-second gap
between cues lives in the BLE session, so the bridge adds no limit of its own. A button has no
state, so the answer (sent, or inside the gap) is only logged.

### The volume's buttons

`volume_buttons.rs` adds two buttons, `volume_up` and `volume_down`, with `commands` alone, for a
profile that exposes a volume with more than one step. One function, `volume_buttons::volume`,
decides that for the discovery entries and for a press, so no button is offered that a press could
do nothing for. They carry no `entity_category`, so Home Assistant shows them among the controls.

### Retained topics and the client

Retained messages are the bridge's memory on the broker, and `Client` replays them. It keeps the
latest payload of every retained topic it was handed and every subscription it was asked for, and on
each connect, the first and every one after a drop, asks for the subscriptions first. Once the
broker has answered every one of them (a refusal counts as an answer; `SUBACK_WAIT`, 10 s, is the
longest it waits, and each filter still unanswered then is reported as refused) it replays the
retained topics in order: `online` for the bridge, every discovery config, every other retained
topic. Only then does it report the connection as connected. Nothing is announced that a command
could not yet reach; a subscription added while connected holds back the retained topics asked for
after it in the same way. A stop puts out what is still held before its `offline`. The bridge just
hands over what changed, whether or not the broker is there. A message that is not retained (the
meters) is sent only while connected and dropped otherwise. A failed connection retries after
`retry_delay`: 2 s doubling to 60 s (`RETRY_MIN`, `RETRY_MAX`), logged at `warn` the first time and
when the reason changes, and at `debug` after.

The client id defaults to `svolder-<host>-<tag>`, the tag being a hash of the socket path
(`socket_tag`). A broker drops a connection when another client presents its id, so two daemons on
one host that shared an id would take it from each other on every reconnect; each daemon has a
socket of its own, and that makes the id its own.

A message too big to read (over `MAX_PACKET`) ends the connection. The first one costs the discovery
subscriptions (`ClientEvent::Skipped`). The second in a row, with no connection lost for another
reason between, is a message that comes back: the client leaves out every subscription and takes no
new one (`ClientEvent::Deafened`), and goes on publishing. The bridge then logs why once, gives the
same words to `version` (`commands_off`), retains `offline` on `B/bridge/H/commands` and announces
every entity with a command topic again, depending on that topic too (`availability_mode: all`), so
Home Assistant shows it unavailable while sensors and states go on. A new bridge, after a daemon
restart or a changed `[mqtt]` section, starts afresh; a stop clears the topic, and so does a bridge
that starts with `commands = true` (`Bridge::start`), for a daemon that ended without a stop.

### Clearing what is no longer there

A device removed from the configuration has every retained topic of its own cleared, including a
discovery config an earlier run left under its node that no control announces any more
(`BridgeTask::leftover`): the bridge subscribes to `<prefix>/+/svolder_<U>/+/config` for each
device, and clears any config it did not publish once it knows the device's own set. A stop (the
daemon's, or a reload that disables the bridge or changes its section) publishes `offline` for
every device and for the bridge before disconnecting, within `STOP_WITHIN` (3 s); a daemon that
dies without one leaves the broker to publish the last will.

## Commands

With `commands = true` the bridge subscribes to each device's `B/U/+/set`. A command
(`BridgeTask::command`):

1. is dropped, with a log line naming the device and the reason, if the payload is not text, the
   device has not been seen, or the key is not a control that discovery announces as writable.
   Nothing restricted is ever on that list, so nothing in the firmware-update family can be
   addressed.
2. is parsed against the device's profile the way `svolder set` parses a value
   (`svolder_mqtt::parse_command`, `command.rs`): a number for a level, snapped to the nearest step;
   `on` or `off` for a toggle; a label or raw number for a select, and `flat`, `eq` or `loudness`
   for the tone-control mode. `max_volume_db` caps a volume in dB, and the clamp is logged.
3. goes to the device's writer as `Origin::Mqtt` in `Mode::Latest`, so a slider dragged in Home
   Assistant is one write in flight and one waiting. A volume goes through `Writer::glide`, so a
   raise above three quarters of the range climbs instead of jumping. A band write asks to switch a
   Flat tone control to EQ (`Options::flat_to_eq`). A preset recall goes through `Writer::recall` as
   one batch. On a device with slots, a pick of a slot is a `recall` action write in
   `Mode::Ordered` and a pick of a built-in setting goes through `Writer::apply` as one batch; the
   bridge asks about neither, as it asks about no band write (`custom`, a save and any name the
   device does not list are dropped, and an action has no command topic of its own).

### A press of a volume button

A press names no level, so the bridge hands each one to the writer as it comes (`Writer::step`),
with the highest step `max_volume_db` lets a press up go to (`volume_buttons::top`). The writer
counts it, by the rules of a press on the web page ([volume-change.md](volume-change.md), "A change
worked out from a level says which"): from the reading of the link that is up, never a kept one, and
from what is on its way.

Two quick presses up judged one by one would come to one step, since the second is held to one step
above the reading until the first is confirmed. So a press that comes while a volume write of Home
Assistant's waits in the writer's line is added to that one (`Task::summed`). It is one write in the
line, under the line's rules: a mute goes ahead of it, an unmute and a higher gain wait behind it,
another front end's level takes its place, and it is counted again from where the volume stands as
it goes out, to no more than it came to as it was asked for. A press of another front end takes its
place too and is counted from the lower of the volume and where the sum goes, so it keeps the
presses down and drops the ones up. The rest are in [volume-change.md](volume-change.md), "Presses
that wait are one write".

What becomes of presses that wait is what becomes of a slider's level that does. A bridge that
stops, for a reload of `[mqtt]`, leaves them to the writer. A device that a reload removes or
renames is stopped with its writer: they are not written, and the daemon's log says so while the
bridge runs. One line in the log stands for a run of presses that are refused for the same reason
(`BridgeTask::pressed`) or held at the cap.

### Retained commands

A retained command is never acted on (`BridgeTask::message`): a retained message on a command
topic would be replayed on every subscribe, so a volume set once would be set again on every
reconnect and every daemon restart. A command is acted on only as it is published, and a retained
one is logged once and ignored.

## The computer's EQ

Each computer is its own Home Assistant device, so two daemons on one broker share no topic and no
id. The host name is read once at bridge start from `/proc/sys/kernel/hostname` (trimmed; empty or
unreadable is `localhost`, with a log line; the reading is injected, so no test reads the real file)
and made safe for ids by `topics::host_id` (lower case, anything outside `[a-z0-9_]` becomes `_`, so
`Desk` and `desk` share one id). The bridge-level unit is `computer_H` (`topics::computer_unit`) in
place of a unit id, and `svolder_mqtt::computer::Computer` carries the name as read, the id and the
unit into every entry and topic function. `svolder_mqtt::computer` builds one switch and one preset
sensor (and, while the controller serves loudness, a loudness switch and a strength number,
`computer::loudness`, whose range and step come from the view; while it serves crossfeed, a
crossfeed switch and a crossfeed preset select, `computer::crossfeed`, whose options are the view's
model table and whose `Custom` is a state, not a command; while the controller has started, a
tube switch, a voicing select and a drive number (`computer::tube`: the voicings' labels from
`svolder_host::eq::tube::voicing_label`, and the drive's range from the plugin's port table, step 1
dB; the state is the number's shortest text), every command one per-field `HostEqOp::Tube` change
through `EqSwitch::change`, the amount as the loudness strength through `EqSwitch::slide`: each value
takes its place in the controller's line as it arrives, and leaves it when a newer value of the same
slider arrives before its turn;
while the view carries `bypass`, a
`Bypass` switch, and while it carries `levels`, the `Chain level`, `EQ level` and `Space level` dB
sensors, `computer::bypass`, the daemon's own numbers to one decimal) under the Home Assistant
device `{identifiers: [svolder_computer_H], name: <host name as read>, manufacturer: svolder, model:
Computer}`. Every DAC or amp device the daemon announces carries `via_device: svolder_computer_H`;
Home Assistant resolves that link when a device registers, so the computer is announced first
(`announce_parent`, the computer's rank, which a reconnect replays before any device's discovery).
`mqtt_bridge/computer.rs` follows the host's view (`ComputerLink`), announces the entities while the
view carries an EQ, and publishes `ON`/`OFF` and the preset name. The preset topic is cleared, not
retained empty, while the EQ is off. A command goes through the host's own `Mode` request, never
through a device's writer. ON with a flat, never edited curve (`computer::nothing_kept`) is not
sent. The Bypass command goes through the host's `Bypass` op (`EqSwitch::change`), never a device
writer; a refusal is logged with the daemon's words and the switch keeps saying what the view
says. An entity whose field the view lacks is not announced, and its discovery is swept at bridge
start; a field that goes away mid-run takes its state topics with it. The level texts go out at
most every second with a trailing publish, so a climb that moves the level every tick does not
flood the broker and the last value always lands. A retained command is never acted on, as for
devices. No volume, mute or point entity exists on purpose.

The first publish of each bridge start clears what an older daemon announced: the `This computer`
discovery topics (unit `computer`, both component kinds, as `computer::legacy_topics_of` lists them)
and the old state, availability and attributes topics under the old `computer` unit, with empty
retained payloads, before the new ones are announced. The old `B/bridge/availability` is left,
because an older daemon on the same broker still uses it. The clear is replayed on every reconnect,
so an older daemon on a broker with a newer one loses its `This computer` device each time: every
daemon on one broker is upgraded together. A DAC that two daemons both serve has one unit id and
shows under the last daemon to announce it.

### The scenes pair

The computer's device also carries the scene pair ([scenes.md](scenes.md)), announced whether or not
the host has an EQ, so the computer's device exists whenever the bridge runs and a DAC's
`via_device` never points at nothing. A `select` `scene` has the scene names plus `custom` as
options (a scene cannot be named `custom`, so the option is never ambiguous). Its state is the scene
that is on, else `custom`, and it stays as last published while the daemon has not read which scene
is on, so a reconnect never flips it. A `text` `scene_save` (`min` 1, `max` 40, no pattern: the
daemon's name rule fits none) saves the current settings under the name typed, without force, so a
taken name is refused in the daemon's words. With commands off the select is a `sensor` and there is
no text. Rename and delete are not on Home Assistant. The select's `json_attributes_topic` carries
`scenes` (names with their parts and whether each is present), `known`, `recalled`, `outcome` (the
last recall made through Home Assistant: `{name, parts, seq}`, or `{name, error, seq}` when the
daemon refused or asked) and `saved` (`{name, seq}` or `{name, error, seq}`). No path of the machine
is published: a refusal about the configuration file, or one whose words name a path, and a part's
note that names one, go as a fixed sentence, while the log keeps the daemon's words. `seq` rises with every
answer (a millisecond clock seeds it), so a repeated answer still changes the attributes and a card
can tell it is new. `outcome` and `saved` are the bridge's, so they are lost on a daemon restart and
a recall from another front end changes `recalled` and the state but not `outcome`. A recall the
daemon asks about (one preset on a device and on the computer) is a question a select cannot answer,
so the bridge logs it, changes nothing and puts the words in `outcome.error`. The code is
`computer/scenes.rs` in the library (pure: entries, options, state, parsing, attributes) and
`mqtt_bridge/scenes.rs` (`ScenesLink`, and `SceneDesk`, the daemon's door through `Origin::Mqtt`).

The same device carries two read-only entities of the untouched path, the path sensor and the
PipeWire config problem sensor, judged by `svolder-ipc` and published by `mqtt_bridge/computer.rs`
while the broker is connected. The bridge holds a slow `Watcher` for them, which reads the route
every 30 s and nothing else. The judging rules and the reads are in
[host-config-check.md](host-config-check.md).

## Principles

**Off, then read-only, then control.** Without `[mqtt] enabled` the daemon opens no socket to any
broker; without `commands = true` it subscribes to no command topic at all. Remote control of a DAC
over a network is opt-in, for the volume-safety reasons in LEGAL.md. A default that listened would
turn every install with a broker into a remote.

**The bridge is a front end like the others.** It reads a feed, writes through the writer, and
inherits ordering, the cap and the climb. A second path to the session would bypass the volume rule
for the one front end that is reachable from the network.

**Parse as the CLI does.** A payload goes through the same control lookup, unit conversion and
refusal as `svolder set`. A re-derived parser would accept what the CLI refuses.

**Never a retained command.** See above: replay on reconnect would turn a past command into a
standing one.

**Pure core, thin shell.** Topics, payloads and discovery are functions; the only I/O is
`client.rs`. That is why goldens can pin the whole discovery output without a broker, and why a
layout change touches one file (`topics.rs`).

**The profile is the schema.** Entities come from `exposed_controls`, so a profile `readout` appears
with no Rust, and the publish list, the discovery list and the command list are the same list. Keep
them one.

**No secrets in the file you can print.** The password serialises as `***`, `Settings` prints it as
`***`, and `SVOLDER_MQTT_PASSWORD` overrides the file so it need not be written at all. The
connection is plain TCP, so a broker that needs protection is reached through a tunnel or a local
broker; TLS is not part of the bridge.

**Reconnect without caller logic.** The client replays its memory on every connect, so the bridge
hands over a change and forgets it; add reconnect handling to the bridge and it will fight the
client.

## Where the code and tests live

- Diagnostics and the identify press: `diagnostic_entries` in `crates/svolder-mqtt/src/discovery.rs`
  (tests in `discovery/tests.rs`), `signal_attributes` and `firmware_state` in `payload.rs`,
  `publish_diagnostics` in `bins/svolderd/src/mqtt_bridge/state.rs` and the press in
  `mqtt_bridge/commands.rs`, tested in `mqtt_bridge/tests.rs` and `bins/svolderd/tests/mqtt.rs`.
- The volume's buttons: `crates/svolder-mqtt/src/volume_buttons.rs` (tests in
  `volume_buttons/tests.rs`), and `press` and `pressed` in
  `bins/svolderd/src/mqtt_bridge/commands.rs`, tested over the real writer and session in
  `mqtt_bridge/tests/volume.rs`.
- Topics, payloads, discovery, commands, tone-control entities: `crates/svolder-mqtt/src/topics.rs`,
  `payload.rs`, `discovery.rs`, `command.rs`, `eq.rs`; tests beside them (`discovery/tests.rs`,
  `eq/tests.rs`) and in `crates/svolder-mqtt/tests/discovery_goldens.rs`.
- The computer's EQ and scenes: `crates/svolder-mqtt/src/computer.rs` (tests in `computer/tests.rs`,
  goldens `computer-commands.json`, `computer-read-only.json`, `scenes-commands.json` and
  `scenes-read-only.json`) and `bins/svolderd/src/mqtt_bridge/computer.rs`.
- The connection: `crates/svolder-mqtt/src/client.rs`, tests in `client/tests.rs` and
  `crates/svolder-mqtt/tests/client.rs`.
- The bridge: `bins/svolderd/src/mqtt_bridge.rs` and its children in `mqtt_bridge/`, tests in
  `bins/svolderd/src/mqtt_bridge/tests.rs` and `bins/svolderd/tests/mqtt.rs`.
- Configuration: `MqttConfig` in `crates/svolder-ipc/src/config/net_config.rs`; the status `daemon status`
  prints is `MqttStatus` in `crates/svolder-ipc/src/socket/protocol/status.rs`.
- Home Assistant files: `contrib/home-assistant/` (a dashboard and themes).
