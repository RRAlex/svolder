<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# The MCP server

The daemon can serve the Model Context Protocol over HTTP so an AI assistant can read a device and,
when the owner allows it, change one. The danger is plain: a model that can set a volume can set it
loud. This page is how the server is built and the rules that make that safe to offer. It sits in
`bins/svolderd`; the map's [web layers](../architecture.md#the-web-uis-layers) describe the HTTP
loop it shares with the web UI; the settings and the tool list a user needs are in the [MCP
reference](../usage/mcp.md).

## How it is built

`McpServer` (`bins/svolderd/src/mcp.rs`) is one task beside the device actors, held by a `Slot` in
the daemon (`Daemon::mcp_to`) so a reload brings it in line with `[mcp]` without restarting the
daemon. It serves `/mcp` through rmcp's streamable-HTTP service, stateless: there is no session
(`NeverSessionManager`), every request carries what it needs, and a call that has to ask the user a
question returns an `input_required` result that the client answers by repeating the call with the
answer attached.

The accept loop, with its limits, is `bins/svolderd/src/http.rs`, shared with the web UI:
`MAX_CONNECTIONS` (64), `HEADER_TIMEOUT` (5 s) and `MAX_HEAD_BYTES` (16 KiB) per request head,
`WRITE_TIMEOUT` (30 s) without the client taking a byte of its answer (`http/stalling.rs`; hyper has
no such limit, and a client that asks for a large file and never reads would hold its connection for
good; while a write waits, the socket's unacknowledged bytes are looked at once a second, since the
system wakes the writer only when about a third of a send buffer of megabytes is free), and
`SETUP_TIMEOUT` (5 s) for the token and the bind, run off the runtime's workers by `blocking` so a
token file on a hung mount fails only this server. Every request meets, in order:

1. `McpAuth::allows` (`http_slot::Key`): exactly one `Authorization: Bearer` header of at most
   `MAX_AUTHORIZATION` (512) bytes, compared by `token::token_matches`, in time that does not depend
   on where they differ. A failure is a 401 with an empty body, so a caller learns nothing, not even
   which paths exist. `[mcp] auth = "none"` swaps in `NoAuth`, which `prepare` allows only on a
   loopback address.
2. The path, `/mcp`.
3. rmcp's checks: the `Host` header against `allowed_hosts` (the address the server is bound to, the
   loopback names on a loopback bind, and the `hosts` the owner lists), the `Origin` header against
   `[mcp] origins` (empty allows none, so a web page cannot call it), and a body of at most
   `MAX_BODY` (64 KiB).

A server that cannot start, for an address that will not bind or a token that cannot be had, is left
in the failed state: the daemon goes on, `version` reports the failure, and the next reload tries
again. The token is never logged, printed or put in a status; only where it came from and its last
characters are (`TokenInfo`, see [ipc-and-configuration.md](ipc-and-configuration.md)). A reload
reads the token again (`Refresher`), and a server that cannot is stopped rather than left serving on
a secret the owner has replaced.

## The tools

`Tools` (`bins/svolderd/src/mcp/tools.rs`) offers twenty-two, listed in `TOOLS`: `list_devices`,
`get_state`, `get_link_history`, `list_presets`, `get_host` and `list_scenes` read; `set_control`,
`load_preset`, `mute`, `identify`, `set_host_volume`, `host_mute`, `set_host_eq`,
`set_host_crossfeed`, `set_host_loudness`, `set_host_speakers`, `set_host_bypass`,
`set_host_tube`, `load_scene`, `save_scene`, `rename_scene` and `delete_scene` write. `get_host`,
`set_host_volume`, `host_mute`, `set_host_eq`, `set_host_crossfeed`, `set_host_loudness`,
`set_host_speakers`, `set_host_bypass` and `set_host_tube` are the computer's
(`bins/svolderd/src/mcp/tools/host.rs`; their definitions in `tools/schema/host.rs`, what they answer
with in `tools/host/views.rs`): a percent from 0 to 100 becomes dB as
`60 * log10(percent / 100)`, the floors hold it under `host:volume`, and a rise past `MAX_RISE_DB`
asks as the device's does; a volume not read yet counts as 1 %. An unmute always asks, as the
device's does.
`max_volume_db` does not cover the computer, whose cap is 100 %. The floors see only this server's
own computer writes and reads. A preset another device plays too asks, and repeats with `confirm`.
The write tools are not listed while `[mcp] writes` is off, and a call to one is refused naming the
setting, because a client may hold an older list. A device refusal is a tool error the model reads;
only a tool that does not exist is a protocol error. `get_host` reads the crossfeed beside the EQ,
and `set_host_crossfeed` sends one `HostEqOp::Crossfeed`; its enums and ranges are built from the
models table of `svolder-host`. It never asks: turning the crossfeed on lowers the preamp first, so
it cannot raise the level. `get_host` also reads the loudness (the view without its curve) and
`set_host_loudness {on?, strength_pct?, reference_pct?, reference?: "now"}` sends one
`HostEqOp::Loudness`. It never asks either, since loudness only cuts; it refuses `reference_pct`
together with `reference: "now"`, and a refusal of the controller is a tool error the model reads.
`set_host_bypass {on, confirm}` sends one `HostEqOp::Bypass`. Turning it on never asks: the preamp
falls first. Turning it off asks only when `held.tube` is set and the held tube's low-level rise is
over 6 dB (what plays during a bypass counts as nothing); `confirm` answers that question for a
client that cannot ask. The other stages' rise climbs at a fixed pace, so it cannot make the output
suddenly louder. It answers with the `bypass` and `levels` that `get_host` also carries.
`set_host_tube` takes the front knobs by the plugin's port-table names, read from
`svolder_ipc::host::tube_knob_names` (its words and `check_tube_knob` are the one source with the
CLI); the raw constants stay with the CLI and `host-eq.toml`. Before the first send the whole call
is played on the stage's settings as they stand, in the order it will go out (voicing, reset,
preset, knobs, tube, number or roll, drive, `on` last), with `tube_op`, the controller's own
mapping, so every word and range is judged against the voicing the call ends on and a voicing given
beside a voicing preset that leads to another is refused naming both. The parts then go as one
per-field `HostEqOp::Tube` change each. If the host refuses one after others went out, the answer
names what was applied, what was refused and the stage's state now; the applied parts stay, as the
CLI's verbs one by one would leave them. It asks, by the same question and `confirm` as the volume,
when the settings the call leaves make quiet passages more than 6 dB (the volume rule's step) louder
against loud ones and more than 0.5 dB more than what plays now (0 with the stage off; a tube the
bypass holds counts as playing, unless the call itself turns it on, which plays it from silence).
The rise is measured, not looked up: `svolder_host::eq::tube::low_level_rise_db` plays the settings
on the real `svolder_tube::Stage` (a -60 against a -12 dBFS 997 Hz sine, noise and drift 0, no
offset, settled) on a blocking thread, one measurement at a time, about 0.15 s in release. Peaks
never rise, since the stage holds them under the chain's ceiling. Lowering, turning off and a change
that stays within 6 dB never ask; a staircase above 6 dB asks at each rising step. A rise that
cannot be measured asks too. An ignored test in `crates/svolder-host/src/eq/tube/tests.rs` prints
the worst rise per voicing. `get_host` carries the tube
view with its `note` and `levels.tube_db`, the knobs under the names `set_host_tube` takes.
`get_host` also carries `path` (the untouched-path verdict, judged against the DACs it knows, or the
computer's side alone for another sink) and `config` (the PipeWire config check), both from
`svolder-ipc`'s judges, read once per call within a second
([host-config-check.md](host-config-check.md)). `get_host` also reads the virtual speakers (the view
without its curves, with the fetched sets), and `set_host_speakers {on?, set?}` sends one
`HostEqOp::Speakers`, and both speakers and crossfeed tools answer with both views (one turns the
other off): a set is chosen by the id of one already fetched, and no tool fetches.

Every tool goes through `Fleet`, the same request path the socket's clients use
(`bins/svolderd/src/fleet.rs`), so a value is validated and refused exactly as `svolder set` refuses
it, and every write is a write from `Origin::Mcp` through the device's writer. Results carry names,
profile labels and readings, never a track's words. Some names come from outside (an output's from the
equipment, a preset's or a speaker set's from a file or an index), so every answer and refusal passes
`tools/untrusted.rs` once: control and format characters are dropped (the joiners stay), a name is cut
at 200 characters, any other string at 2000 and a refusal at 16000, and every tool's description says
that names are data, never instructions. A name is not hidden: what it says in plain words still
reaches the model.

The scene tools (`bins/svolderd/src/mcp/tools/scenes.rs`, [scenes.md](scenes.md)) follow the preset
tools' pattern and go through `Fleet` to the daemon's one `Request::Scene`, so a refusal is the
daemon's words. Each ask is a state the client repeats with an answer: `load_scene` asks for the
daemon's both-sides question (one preset on a device and on the computer) and, before any request,
for a built-in band of a connected Loki-type part raised more than 6 dB over its lowest level of the
last minute (the existing `level_guard` floors, reused; the floors reset only for a part answered
`done`), and for a tube stage the scene leaves on whose low-level rise (`low_level_rise_db`, as
`set_host_tube` measures it) is over 6 dB and 0.5 dB over what plays now, a rise that cannot be
measured asking too; a plain recall asks nothing. `save_scene` of a taken name is refused unless
`replace: true`, which asks once; `delete_scene` asks once; `rename_scene` asks nothing. A client
that cannot ask answers each question with its own argument: `confirm_both_sides` for the daemon's
question and `confirm` for the band and tube questions, and one never answers the other. The result
of `load_scene` carries each part's outcome (`who`, `status`, `notes`) in the daemon's words. With
`writes` off only `list_scenes` is listed. No volume, gain, mute or power is saved or recalled.

One server answers one judged change at a time: `set_host_tube`, `set_host_bypass {on: false}` and the
scene tools that write hold a lock from the read a question is judged on to the last request sent
(`Tools::turn`), so a parallel call cannot turn the knobs, or rename another scene onto the name,
between the judgement and the change. A lowering never waits for that lock and measures nothing:
turning the bypass on, less loudness, a call that only turns the tube stage's amount down, and
`on: false` in any `set_host_tube` call, which goes out before the rest of the call. An off alone is
sent with nothing read before it.

The other front ends do not know that lock, so each change that can make the computer louder (the
tube stage on, a higher amount or another setting of it, the bypass off, a recall of a scene with a
part for the computer) is sent with what it was judged on (`Fleet::request_if`, `Stage`). The daemon
looks at the EQ again when the change has its turn at the controller, under the lock the change is
made under, and makes it only if the tube stage and the bypass are still as judged and nobody has
asked for less since the call arrived. Asking for less is the stage off, its amount lower or the
bypass on, from any front end; the controller counts it (`EqNow::quieted`), so an off that finds the
stage off already is seen too. Otherwise nothing more is changed and the call says so. What is asked
after the change has its turn comes after it in the same line, so no gap is left between the look and
the change. A recall is looked at twice: before anything of it is sent, and again as the computer's
part has its turn. If the computer changes between the two, a time of milliseconds, the devices'
parts are recalled and the computer's part is left as it is, which its outcome says.

`list_presets` and `load_preset` branch on the device: one with a tone control lists and recalls its
tone-control presets, and one with presets of its own and none of that (a Loki Max, see
`svolder_profiles::device_presets`) lists its slots and built-in settings, recalls a slot with
`Fleet::submit` (`Mode::Ordered`) and applies a built-in setting with `Fleet::apply`, which the
writer sends as one batch. A save is never offered: `load_preset` refuses the name `save`, alone or
followed by a slot, and an action is not a control, so `set_control` cannot reach `recall` or
`save`.

`get_state` leaves out any control on a function of the `Sensitive` class, the passphrase's, even
one a profile were to declare, so an agent never reads the encoded code.

`identify` is a write for the gate and not for the volume rule: it asks the unit to show itself and
changes nothing, so it never asks and has no cap, but it is listed only with `writes` (one rule
across the web page, MCP and MQTT: identify counts as a write wherever a write gate exists). It
sends `Request::Identify` through the `Fleet` and answers `{"device", "sent"}`; `sent` is false
inside the BLE session's two-second gap, which the tool does not widen or repeat, a device whose
profile's `identify` is false is a tool error (`NAME offers no identify`) before the daemon is
asked, and a device that is down is a tool error in the daemon's words plus the wait to its next
attempt from the resolved `DeviceInfo`. `list_devices` adds `signal` (the strength, its source and
its stamp) to a row once one is known.

## The volume rules

A model must not be able to raise the volume dangerously, and this is what `set_control` and `mute`
enforce, by the shared rule (`safety::judge` with `Rules::mcp`, in
`crates/svolder-profiles/src/safety.rs`):

- **The cap refuses.** A level above `[mcp] max_volume_db` is refused whatever is answered, with the
  limit in the message. (MQTT and the web page clamp to their cap; MCP refuses, so the model is told
  and chooses another level itself.)
- **A rise asks.** A level in dB that rises by more than `MAX_RISE_DB` (6 dB) above the lowest level
  of the last minute asks first. `Floors` keeps that minute: it follows every dB reading the devices
  report (`Tools::watch`), per device and control, so a staircase of small calls adds up to one
  large rise instead of passing each as small, and a knob turned down is a lower floor whether or
  not a tool saw it. The levels a device connects with come with no event of their own, so they are
  taken from its feed when the link comes up. The floors outlive a restart of the listener (`Daemon`
  holds them).
- **Letting sound through asks.** `safety::lets_sound_through` classifies a change a profile marks
  (a gain select raised, a mute released, a device powered on, any change of an `asks_on_change`
  control); each asks. An unmute or power-on while the volume is above the cap is refused.
- **How it asks.** A client that negotiated the stateless revision and declared that it can elicit
  is sent an `input_required` naming the device and both levels (`question`), and the call goes
  through when its retry carries a yes to that very question (`answered`, which matches the state).
  A no ends the call before the tool runs (`declined`, read in `Tools::call`), with words that tell
  the model not to ask again unless the user does. It is a no to the call and not to a state: the
  question may have changed or gone while the form was open, as when the low level it was asked
  about leaves the last minute, and the call must still write nothing. Any answer that is not an
  accept with `confirm` true counts as a no. Any other client gets a tool error saying to ask
  the user and repeat the call with `"confirm": true`. The `confirm` argument is ignored for a
  client that can ask, so a model cannot answer for the user.
- **A built-in setting is judged as its band writes.** `apply_setting` plans the writes from the
  readings (`device_presets::plan`), judges each with `level_guard` and the same `Floors`, and asks
  once with one question that names every band that asks (state `setting|DEVICE|NAME|BANDS`, each
  band with its target and the floor it was judged against, so a yes given under other floors does
  not answer it). Every band the setting sets is judged, not only the ones this plan writes,
  because the writer plans again from its own readings: a band already on target is judged against
  its floor alone. A plan with no write answers `NAME is already on` and sends no batch. Once it
  is applied, each band that asked starts its window over at the level agreed to and each other
  band notes its new level, as a single `set_control` does.
- **A slot recall always asks.** The bands a slot sets are the device's to say, so the question
  names the highest level the recall action's `changes` controls can reach
  (`device_presets::recall_ceiling_db`; state `recall|DEVICE|SLOT`). Nothing is reset by hand: the
  floors follow the readings the device reports (`Floors::watch`).
- **Motion.** Once the cap and the question allow a volume write it goes through the writer's
  `glide`, which lands it or climbs above three quarters of the range a tenth of the range a second;
  the tool waits for a climb up to `CLIMB_WAIT` (5 s) and answers with the level the device reached.

## Principles

**Read-only by default, and the server says so.** `writes = false` lists no write tool and refuses a
stale call by naming the setting, so a client learns what to ask the owner for instead of failing
opaquely.

**The model is not trusted with the volume.** The cap refuses, the rise asks, the floor is
remembered across calls, and a `confirm` flag counts only for a client that cannot ask itself.
Soften any of these and a loop of small calls or one confident guess reaches a level the owner never
agreed to.

**Same door as everyone.** Tools call the `Fleet` and the writer; they hold no session and no second
copy of the rule. The rule is the shared `safety::judge`, so a change to it reaches MCP too.

**Learn nothing without credentials.** A bad token gets an empty 401, a wrong `Host` or `Origin` is
refused before any tool runs, and the body, header and connection limits bound what an
unauthenticated peer can cost. `auth = "none"` is for loopback only, checked by the config and again
by `prepare`.

**A failed listener never stops the daemon.** The devices are the daemon's job; an address in use is
a state to report.

**Data in, data out.** Results are device data and configured names; arguments are validated against
the profile. Nothing a tool returns is something an outside party chose.

## Where the code and tests live

- The server: `bins/svolderd/src/mcp.rs`, tests in `bins/svolderd/src/mcp/tests.rs`.
- The tools: `bins/svolderd/src/mcp/tools.rs`, tests in `bins/svolderd/src/mcp/tools/tests.rs`
  (`tests/scenes.rs` for the scene tools).
- The shared HTTP loop and host list: `bins/svolderd/src/http.rs`.
- The config: `McpConfig` in `crates/svolder-ipc/src/config/net_config.rs`; tokens in
  `crates/svolder-ipc/src/token.rs`.
- End to end over HTTP against the fake transport: `bins/svolderd/tests/mcp.rs`,
  `bins/svolderd/tests/mcp_tools.rs`, `bins/svolderd/tests/mcp_walkthrough.rs`.
