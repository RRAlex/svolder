<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# The life of one volume change

A press of `+` on the TUI's device screen, from the key to the reading that comes back. Every name
below is a real function; the tests of a file sit beside it.

1. **Key to intent.** `take_key` (`bins/svolder/src/tui/run/input.rs`) hands the event to
   `App::key` (`tui/app/dispatch.rs`), which turns a key press into a list of `Intent`s, and
   `App::on_screen`, which tries the keys every screen shares and then `App::device_key`
   (`tui/app/controls.rs`). `+` and `=` call `nudge("volume", 1)`, which finds the volume control
   in the profile and `step_level` builds `Intent::Set { key: "volume", value: "up", .. }`.
   Nothing here touches a radio or the clock; the `App` is plain state.
2. **Intent to backend.** `send` and `dispatch` (`tui/run/events.rs`) pass each intent through
   `App::paces` (`tui/app/glide.rs`), which drops a raise of the volume above three quarters of its
   range unless the glide's credit, a tenth of the range a second, pays for it. What passes goes to
   `execute`, which calls `Backend::set` (`bins/svolder/src/backend.rs`) without waiting for the
   echo. With a daemon, `Backend::set` builds a `Request::Set` and `RemoteBackend::write`
   (`backend/remote.rs`) sends it with `Client::request`
   (`crates/svolder-ipc/src/socket/client.rs`). With no daemon, `DirectBackend::set`
   (`backend/direct.rs`) builds the message itself (as in step 5) and goes straight to step 6.
3. **The daemon takes the request.** The socket server (`serve` in
   `crates/svolder-ipc/src/socket/server.rs`) calls `Daemon::handle_from`
   (`bins/svolderd/src/handler.rs`), which maps `Request::Set` to a `Command::Set` and calls
   `Daemon::write`. That resolves the device and submits the command to its writer with
   `Writer::submit`.
4. **The writer and the volume rule.** The writer (`bins/svolderd/src/writer.rs`) is the one
   door every front end's write goes through: the socket, the web page, MQTT and MCP, each as its
   own `Origin`. It queues writes per function, drops what a newer slider value replaces, and
   works out a relative step (`up`, `down`) from where the volume is heading, not from a stale
   reading (`Task::resolved`, `roles::next_step` in `svolder-profiles`). A step the device has
   reported nothing for since the link came up is refused with "no current value for volume", and
   the actor asks the device for its readings. A write to an absolute level from the web, MQTT or
   MCP takes `Writer::glide`, whose task asks `safety::judge`
   (`crates/svolder-profiles/src/safety.rs`) whether the level may land at once or must climb; a
   level under a louder write still on its way is written behind it, not climbed to.
5. **Command to frame.** The device's actor runs the command: `Actor::run_command`
   (`bins/svolderd/src/device/commands.rs`) calls `build_set`, then `codec::intent` for a literal
   value, or `build_relative` for an `up` the writer had no reading to work out from, which uses
   `roles::relative_step`. Both produce a `Message` for the function the profile names.
   `Actor::send` refuses the firmware-update family and the passphrase function before anything else.
6. **Message to bytes to air.** `Session::set` (`crates/svolder-ble/src/session.rs`; `set_no_wait`
   when nobody waits) calls `encode_command` (`crates/svolder-proto/src/frame.rs`), then the
   session's private `write`, which spaces writes and calls `Link::write`. For a real adapter that
   is `BluezLink` in `crates/svolder-ble/src/bluez/transport.rs`; for the fake, an in-process
   `FakeDevice` that answers real frames.
7. **The reading comes back.** The device answers with a notification. `Session::recv` reads it,
   its private `fold` runs `decode_notification` (`svolder-proto`) and
   `DeviceState::apply_notification` (`crates/svolder-ble/src/state.rs`) records it. The actor's
   loop (`bins/svolderd/src/device/link.rs`) wakes on it, and `Actor::publish_status`
   (`device/publish.rs`) sends an `Event::Status` to every subscriber and records it in the ring
   the web strip and `history` read.
8. **Back to the screen.** `Client::subscribe` feeds `RemoteBackend::next_status`
   (`backend/remote.rs`), which hands the TUI an `Update`. The loop calls `heard`
   (`tui/run/events.rs`), which calls `App::apply` (`tui/app/readings.rs`); the next pass of the
   loop calls `render::draw` (`tui/render.rs`) and the new value is on the screen. Every other
   front end, on the same stream, learns of the change in the same way: the web page over its
   server-sent stream, MQTT as a state message.

A press does not wait for step 7: the screen shows the old value until the device confirms, so
what is drawn is always what the device said, never what a key hoped for.

**A reading kept from before a lost link is shown, never worked from.** A knob can be turned while
the link is away, and a refresh can go unanswered, so a `down` from the reading before the drop may
be a rise. The writer and the actor work out steps, glides, recalls and settings from what the
device has reported on the link that is up (`Feed::current`, `DeviceState::current`). With nothing
reported, a relative step is refused and the device asked for its readings again
(`Session::ask_again`; no command waits for that refresh or its answer), and a glide goes by the
rule of a volume never read, at most three quarters of the range first. The first report may be from
before a lowering just written, so a step that waited for it goes from the lower of the two, in the
writer (`Task::refreshed`) and in the actor, which remembers the step it last wrote to each level
until the device reports it, for five seconds at most (`Actor::written`). A glide to a level at or
below the kept reading was meant as a lowering (`Situation::kept`): it writes three quarters at most
and climbs no further. An absolute lowering and a mute need no reading and always go out. MCP
measures a rise, checks an unmute against the cap, and a direct session works out a step, the same
way. Every reading a front end is handed says whether it is such a one (`ValueObject.kept`). The
TUI, whose bars and selects work out their own values, steps no select, band or loudness from it
(`App::current_raw`), and judges a press on the Volume's bar as a glide is judged (`meant` in
`tui/app/glide.rs`).

**The web page may read a step after the answer to a later one.** Its writes are answered on their
own connections, and its readings come on the stream. So the page keeps the levels its own steps
took the device through before the step it asked last (`before` in `core/volume-ask.js`), and a
reading of one of them, in their order, is that step read late: the step asked still stands, for
what is shown and for the next press. Any other reading after the answer is another front end's, or
the device's knob, and the next press goes on from it; so is one of the page's own steps once a
later one was read. Within `LATE_MS` of the answer another front end's change to just such a step,
or any level read before the answer, cannot be told from a late reading: a press made then still
goes no further than itself from there, by the rule below, and after it the page takes the reading
as it is. While the device climbs to the step asked, that step stays the one shown, however long the
climb takes. The computer's volume has no such rule, since its writes name a level only: Ember's
dial takes every such reading for another program's.

**A change worked out from a level says which.** Between the reading a front end shows and its write
another one may have lowered the volume, and that lowering may not have been read back. Two kinds of
write name the level they go from, and the writer judges both by the lower of the reading and the
steps on their way (`Task::base`), as they arrive and again as they go out. A press on the web page
(`from` in its body, the level it was counted from) goes no further than itself from there
(`Writer::press`, `safety::pressed`), or, for a press up during a climb, from the climb's target
(`safety::pressed_from`): a lowering by anyone has ended that climb. The climb is on until its last
step is answered (`Task::climb_reached`), so a press that comes while that step is on its way counts.

The page sends one write at a time, and what a press replaces while it waits is never sent, so the
press carries it (`onTop` in `web/core/volume-actions.js`). Presses add up, the ones down also when
the newest was counted from another front end's level (and from where the ones before them landed,
where that level was read before they did: `posted`). A press up on a dragged level becomes part of
that level. So does a press down where the level is a raise from the write on its way: the two are
sent as one press from there. Where the level is a lowering the press down goes alone, since sent as
a level it could raise what someone else has lowered. A touch, `volume/stop`, is a press of no
steps. While the device has reported nothing on this link both are refused (`ask_reading`), as are a
band's and the loudness's step. A drag or a click on the dial names a level, no reading. A step of
the TUI's own climb (`Request::SetFrom`) is worked out for one level only, so a raise is dropped
once that level no longer holds, or while only a kept reading shows it (`Task::strays`), and a
lowering is held to a deeper one, and to three quarters of the volume while nothing is reported
(`Task::lowering_limit`). With no daemon, `DirectBackend::set_from` judges that step the same way,
against a knob turned meanwhile. The writer forgets a step without an answer after five seconds and
the TUI does not, so a climb from a lowering that was never confirmed writes that lowering again
first and goes on from its answer (`unconfirmed` in `tui/app/glide.rs`).