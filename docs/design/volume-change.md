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

**A knob turned down during a climb ends it, whenever its report comes.** The writer judges every
reading as the feed changes (`Task::feed_changed`), since a step on its way may land before the climb
is next paid. A report the session reads before it writes a step (a refresh's, once the device is back
on), or while the step waits for its echo, may never reach the feed's readings: the echo replaces it.
So the session keeps the level it held as the write went out and what was reported after that
(`Session::overtaken`), the actor notes them in the feed (`Feed::overtaken`), and the writer looks
there as the write is answered (`Task::turned_meanwhile`).

**A step is looked at once more as it is written.** It may wait at the actor, behind another
control's write whose wait for its echo reads the knob's report. So a step worked out from a level is
handed over with what it was worked out from (`Command::Step`, `Basis`), and once every wait before
the write is over the session reads what has arrived and judges the step by it
(`Session::set_step`). A direct session writes by the same rule (`DirectBackend::write`).

- **A climb's step**, the writer's or the TUI's own, is not written when the device reported less than
  it came from. The actor brings the feed up to date and answers with the reading, which ends the
  climb.
- **A press**, a relative step or the web page's, is counted again when the last report is below
  what it was worked out from, or below the steps on their way that it went on from: it goes as far
  from that report as it was asked to go, and never above the step handed over. The echo of a step
  written without waiting is no such report, and neither is the level read as the last of those went
  out (`Session::follow_echoes`). The feed says what the press was written as (`Feed::recounted`),
  and the writer works the next one out from there. A press on the web page that comes to a climb
  goes with the climb: a knob turned down ends both.
- **A lowering** is not written over a lower level: one on the TUI's bar (`Writer::set_from`), a
  touch on the page's dial, and a level below the volume that the page, Home Assistant or an
  assistant asks for (`Writer::glide`). The writer keeps what such a level was asked for as
  (`Meant::basis`), so one that waited there is held to a lower reading too. Asked for above a
  deeper level that still waits in the line, it is a raise from that one (`Task::waits_below`). A
  louder step on its way as the lower level is read would land after it, so the level read is
  written then, behind that step.
- **A raise to a level asked for as such** goes out as asked where it lands at once, at three
  quarters or below: the knob turned down meanwhile gives way to it. Above that its first step is a
  climb's step, also on a muted or switched-off device, where no other follows.

The look waits for no answer, so it delays a lowering of a level the device has reported by nothing:
one waits for the write before it and the 20 ms between writes, no more. While the device has not
said where the level stands, on this link or since it came back on, a climb's step is not written
and a press is refused.

**A lower volume waits until the device has said where the volume stands.** The front ends show the
level from before the device was off or away, and the device may be far below it, so a level at or
below the one shown may be a rise. It is judged a lowering as it is asked for (`Pending::lowers`),
so it stays one where the level is heard before it goes out, as behind a mute whose echo is awaited.
`Session::set_step` turns such a one away at once (`Session::unheard`, `BleError::Unheard`), and the
actor asks for the readings again. The writer keeps it outside the line (`Task::waiting`) while the
feed says the volume is still to be heard (`Feed::unheard`), so nothing waits behind it: a mute goes
as ever. Once the device has reported the volume, the lower of the two is where it is left
(`Task::settle_waiting`): a level above the one heard writes nothing and is answered with the
reading, but where a louder step is on its way, which lands after what was heard, the level heard is
written behind it. Only the newest lowering waits, in place of the one before it and no longer than
that one had left; a step of the TUI's bar does not take back a deeper one of another hand, whether
that one waits here (`Lowers::replaces`) or in the line (`Lowers::others`), and a level asked for
above the one shown is a raise, which goes out as asked and takes its place. Above three quarters of
the range only the command line's does: from the page, Home Assistant or an assistant it begins with
a climb's step, which is not written just after power-on, and the lowering stays. After two seconds
without an answer (`LEVEL_WAIT`) the lowering goes out all the same, to three quarters of the range
at most (`Session::lower_unread`), and waits for no echo, so nothing waits behind it: who asked for
the echo is told that nothing has confirmed it. With its link (`Feed::links`) it is dropped,
whatever level the device comes back at, and so it is once the device has been off since it was
asked for (`Feed::power_offs`), be it back on by then. A mute and a power-off do not wait for the
answers to a refresh either, from no front end (`Session::set_and_wait`).

**What lets sound through goes out behind that volume.** An unmute, a gain that is not lowered and a
power-on (`safety::may_let_sound_through`) asked for while a lowering waits, or is with the actor on
its way out, would be heard at the level from before. So the writer holds them (`Task::hold`,
`Task::behind`) until the lowering is written or was not needed, and then sends them in the order
they were asked for (`Task::release`). They stay in flight in the line, so a newer write of the same
control waits there and takes the held one's place at once. A mute goes out as ever and drops a held
unmute and gain, and a power-off drops everything held (`Task::outdate`). So does a mute or a
power-off at the device itself, a lost link, and a lowering the device was not written
(`Task::lowered`): its asker is told why, never that it is done. Only where the device has said that
it is off, and a power-on is held, does a mute wait for that one, since a device in standby may not
take it (`Task::off`). It goes out right behind the power-on, or as soon as that is dropped or the
device may be on, and nothing but a newer write of the mute drops it (`Task::free_mutes`). With no
lowering that waits nothing is held. One asked for before the lowering goes first if it has left the line; an unmute or a gain
still in it, which would go out at the same moment, goes behind the lowering (`Task::goes_before`).
The terminal sends one write at a time, so it asks to be told at once that its write waits
(`Backend::send`, `early` in `Request::Set`): the mute pressed next is not kept behind it.
`DirectBackend` holds and drops the same way.

A front end that sends the steps of a drag is told at once that its step waits (`Response::Waiting`,
`Glided::Waiting`), so its next step goes out and takes that one's place; any other is answered when
it is over. While one step of a drag waits so does every other, also one above the level shown: what
it would be a raise from is not known yet. No later step of a drag of the TUI's bar goes above the
level heard (`BarDrag::ceiling`), nor up while the daemon may have heard the level and the TUI has
not read it yet (`outruns_level`). `DirectBackend` keeps a lowering that waits the same way. An ask
or its answer may be lost as the device comes on, so the session asks once more after a second
(`Session::ask_again`).
A volume the device has never reported shows no level to go below, and goes by the rule of a volume
never read.

A step written before the report is read still lands, over the turn. For a climb's step and a press
it is left so: writing once more, from the level reported in between, would undo a knob turned once
more while that write is on its way. The level written in a lowering's place has that limit: a knob
still turning down then ends where it stood at that write, never above what the lowering asked for.

A knob turned up does not always end the climb: one click up may equal the step on its way and is
taken for its echo, and a turn up during a glide's first step is left alone. The climb then goes on
to what was asked, never above it.

**A reading kept from before a lost link is shown, never worked from.** A knob can be turned while
the link is away, and a refresh can go unanswered, so a `down` from the reading before the drop may
be a rise. The writer and the actor work out steps, glides, recalls and settings from what the
device has reported on the link that is up (`Feed::current`, `DeviceState::current`). With nothing
reported, a relative step is refused and the device asked for its readings again
(`Session::ask_again`; no command waits for that refresh or its answer), and a glide goes by the
rule of a volume never read, at most three quarters of the range first, where it asks for more than
the kept reading. The first report may be from before a lowering just written, so a step that waited
for it goes from the lower of the two, in the writer (`Task::refreshed`) and in the actor, which
remembers the step it last wrote to each level until the device reports it or has said where the
level is instead (`Actor::written`, below). A glide to a level at or below the kept reading was
meant as a lowering (`Situation::kept`): it waits for the report, as above, and climbs no further. A
mute needs no reading to go out. MCP measures a rise, checks an unmute against the cap, and a direct
session works out a step, the same way. MCP also reckons with what the device has yet to answer
(`Writer::on_way`) and with where a volume that walks is and is heading: a rise, a higher gain's too,
is measured from the lowest of them all, and an unmute or a power-on is judged by the loudest
(`Tools::bounds`). Every reading a front end is handed says whether it is such
a one (`ValueObject.kept`). The TUI, whose bars and selects work out their own values, steps no
select, band or loudness from it (`App::current_raw`), and judges a press on the Volume's bar as a
glide is judged (`meant` in `tui/app/glide.rs`).

**A drag down on the TUI's bar stays below another hand's level**, for as long as the button is held
and as it is let go: once the volume reads anything but where the drag has it, what the pointer asks
for at or below where the drag began goes no higher than that reading (`meant`). Where another hand
lowered the volume, the drag counts as begun where the pointer stood then, so a bar held above the
volume and let go there raises nothing; nor does it where a louder step of its own was not read
before that hand's level (`rests`). The bar knows the steps it sent, so a late echo of one of
them is not taken for another hand's level (`App::heard_at`). Once the pointer has gone below that
level the drag has the volume again, and above where it began it asks for a raise.

**A drag on the web page raises nothing from a level below the finger.** The finger is still on its
way down where the device came back quieter or another hand lowered the volume, and it knows
neither. So the page sends the number of the pointer's hold with each step (`createHold` in
`web/core/volume-actions.js`), and where the pointer took hold, or came down to the volume, when
that asks for nothing (`grip` in `web/core/volume-ask.js`, `Writer::hold`). The writer remembers a
drag by its number, over a power-off and a lost link, with the steps it wrote and where the finger
is (`Dragged`). While the level read is not one of those steps and is below the finger, no step of
the drag is written; it is answered with the reading. A lower level another hand asks for counts
before it is read (`Task::above_level`). Once the finger is at that level or below, the drag has the
volume again.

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

**A held `+` does not run ahead of a device that walks.** Where the profile says that the device
goes to a level step by step (`walk_step_ms`, handed to the page with its volume), a raise that a
button or a key kept down repeats asks nothing while what was asked is `HELD_AHEAD` (2) steps or
more above where the device stands, also in a climb (`nudge` in `web/core/volume-ask.js`): the
page's own ask while it shows that one, else the step the device is on its way to. So the volume
stops within two steps of the release (after a Page Up kept down, within one of its jumps and a
step), and what was asked stands. Each hand says of its press whether it is such a repeat; a tap, a
notch of the wheel and a `−` never are held back. The terminal and `svolder set volume up`, which a
desktop may have on a key, cannot tell a repeat from a press. There a raise that comes within 80 ms
of the one before it is taken for one, and asks nothing while the end of the walk is more than that
raise above where the device stands (`roles::held_ahead`, asked by `App::paces` and by the writer in
`Task::held_ahead`). Home Assistant's buttons are not held back. No other device meets this: a held
`+` slowed to its answers would climb slower than the daemon does.

**A change worked out from a level says which.** Between the reading a front end shows and its write
another one may have lowered the volume, and that lowering may not have been read back. Two kinds of
write name the level they go from, and the writer judges both by the lower of the reading and the
steps on their way (`Task::base`), as they arrive and again as they go out. A press on the web page
(`from` in its body, the level it was counted from), or of Home Assistant's two volume buttons
([mqtt-and-home-assistant.md](mqtt-and-home-assistant.md)), goes no further than itself from there
(`Writer::press`, `Writer::step`, `safety::pressed`), or, for a press up during a climb, from the
climb's target (`safety::pressed_from`): a lowering by anyone has ended that climb. The climb is on
until its last step is answered (`Task::climb_reached`), so a press that comes while that step is on
its way counts.

The page sends one write at a time, and what a press replaces while it waits is never sent, so the
press carries it (`onTop` in `web/core/volume-actions.js`). Presses add up, the ones down also when
the newest was counted from another front end's level (and from where the ones before them landed,
where that level was read before they did: `posted`). A press up on a dragged level becomes part of
that level. So does a press down where the level is a raise from the write on its way: the two are
sent as one press from there. Where the level is a lowering the press down goes alone, since sent as
a level it could raise what someone else has lowered. A touch, `volume/stop`, is a press of no
steps. While the device has reported nothing on this link both are refused (`ask_reading`), as are a
band's and the loudness's step. A drag round Ember's dial is presses. A click on its ring, and a
drag in Paper or Signal, names a level, no reading. A step of the TUI's own climb, and a lowering on
its bar (`Request::SetFrom`), is worked out for one level only, so a raise is dropped once that
level no longer holds, or while only a kept reading shows it (`Task::strays`), and a lowering is
held to a deeper one (`Task::held_down`), and waits while the device has not said where the volume
stands. With no daemon, `DirectBackend::set_from` judges that step the same way, against a knob
turned meanwhile. The writer forgets a step without an answer once the device has said more (below)
and the TUI does not, so a climb from a lowering that was never confirmed writes that lowering again
first and goes on from its answer (`unconfirmed` in `tui/app/glide.rs`).

**Presses that wait are one write.** A button that names no level (`Writer::step`) adds its press to
what the same front end has waiting in the line for that level: to the presses before it, or to its
slider's level, which stays first (70 on its way, 75 waiting, 30 presses down: 45 goes next). Where
that level was a lowering, the presses go from where the volume is as they go out, if that is lower
by then (`Sum::lowers`). Behind a write of its own that is on its way it counts from the level that
one asked for, unless the device has reported a level that is no step of ours since. A press up
counts from another front end's level as well, whether that waits or is on its way, but for one sent
without waiting for its answer and one above three quarters of the range that is out
(`Task::waits_for`, `Task::heads_for`). The sum keeps the order (`Presses`): a press up at the cap
or the top goes nowhere, so the press down after it is still a step down, and the first press down
ends a climb where the volume is, also when a press up takes it back, so the presses up before it,
which had moved the climb's target, go with it. As the sum goes out it is counted again from the
lower of the reading and the step last sent (`Task::rejudged`, `Task::first_again`), and never comes
to more than it did as it was asked for. With nothing read on this link a press up is refused, and
the device is asked for its readings; the presses down go as a relative step.

**A step whose echo is lost stays in doubt until the device says more.** The level still reads what
it did before the write, and the device may stand at the step, so the lower of the two counts, for a
step up as for a step down, however long ago the write was (`Handed` in `writer/handed.rs`, for the
writer and for the actor). A report of the step itself ends that, and so does a report of another
level once the echo can no longer come (`ECHO_WAIT`, 2 s): one that comes sooner may be from before
the write, and one that repeats an earlier step of ours is that step's echo. Where the device said
no more than that, it is asked for its readings 5 seconds after the write (`Handed::ask_due`). What
it says on another link ends the doubt at once. Otherwise the step counts for `ASKED_LIFETIME`,
those 5 seconds, unless it is read back, and one that still waits in the line counts for as long as
it waits (`Task::fresh_asked`). A write that was refused never reached the device and leaves the
step before it in doubt. A front end that names the level it goes from sees the one from before the
write, so its raise is not written; the writer then asks the device for its readings again
(`Command::AskAgain`), and the next one goes from what it reports.

**A mute and a power-off do not wait behind the line.** Whichever front end asks, a mute goes ahead
of the writes that wait, a volume's among them. So does a power-off, but for a lowering of the
volume, which a device in standby may not take. A lowering is a level below the reading, the step on
its way or a level that goes out before it, and one that waited as a raise is looked at again as the
power-off comes (`Task::may_turn_down`, `Task::drop_raises`). The last lowering goes out first, ahead
of the other controls' writes, and the power-off then. The volume's other writes that wait are
dropped and answered so, louder or not: the device ends at that last level with them or without. A
lowering before it stays only where the last one is a step from it, or where an unmute that waits
between the two would play what was there before (`Slots::keep_lowerings`). Neither overtakes what
is in flight, which is one write per control at most: right after an input and a volume it is the
third to go out. The unmutes that wait as a mute comes are not written, and are answered so. Both
stay behind a waiting write that powers the device or sets its gain, and a power-off behind an
unmute, which they might otherwise be undone by (`Sound` in `writer/slots.rs`), and one that cannot
go yet, since a write of its own control is unanswered, holds back nothing that was asked for before
it. What waited keeps its order and is judged again as it goes out, but the volume's raises that a
power-off went ahead of are dropped and answered so (`Task::drop_passed`). A device in standby may
never answer the others, and each is waited for up to 2 seconds, so a power-on and what was asked
for since the power-off go ahead of them: it waits for the one that is out at most. A write that
takes the place of one of its own control does not go ahead of a power-on asked for in between, nor
an unmute ahead of a lowering (`Slots::stands_at`). A slider's lowering that took the place of a
typed one before a power-off stays there whatever is asked for after that, unless a newer lowering
takes its place (`Sound::LowersLast`). Nothing else that lets sound through moves ahead: an unmute,
a higher gain and any other power-on wait behind a lowering, as above.

## A device that takes its time

A Kara walks its volume a step at a time and reports each, ignores a write that comes too soon after
a report, and says nothing to a write of the value it holds ([the protocol](../protocol.md), "The
Kara's pace"). Its profile says so (`Profile::pace`), and only then does anything here differ
(`Profile::takes_time`): the session writes in the device's own time
(`crates/svolder-ble/src/session/pace.rs`), and every step is worked out from where the level is on
its way to (`Session::heading`, `Feed::level`) instead of from the last reading. A press down counts
from there too, so right after two presses up it takes one of them back, but in the middle of a way
up that goes on by more than two steps it ends that way where the volume is (`roles::step_from`).

- **The last word stands until the device is seen at rest on it.** A level, a stop or a mute that was
  asked for last is written again while reports show the volume going past it, away from it or on
  towards a louder step, and once more where it has come to stand above it. That holds for a walk of
  this session's and for one it knows nothing of: another session's, or one that was on before the
  link came up. What ends it is the device at rest there, another ask, or another hand's turn.
- **What takes sound away goes at once**: a mute, a power-off, a level no louder than the one read or
  the one on its way. The device may have ignored it, so it is looked at again after a report, at
  six moments that move through a step (`Times::quiet`), since how long the way there and back takes
  is not known; one of the six falls into the time in which the device listens. A mute or a power-off
  is written again until the device has said it. A level is written again only after a report of the
  volume above it, or once at the end of the quiet that it fell into: another hand may have the volume
  lower by now, where the same level is a raise. While the volume is reported at or below it the level
  waits (`Paced::heard_level`), since a way up may go on past it, until it is seen to be taken or the
  volume to stand.
- **What lets sound through waits**: a raise for the end of the walk that is on and the quiet after
  it, an unmute for a lowering the device has not shown it took and for a walk that ends within
  2 seconds. Where the reports stop meanwhile it goes out only after one of the volume, never in
  silence, and is given up after 10 seconds without one. It is judged afresh as it goes out and written
  once, never again: another hand may have muted or lowered since. A power-off drops a raise that waits,
  as in the writer's line. So does another hand's turn of the level, which has the presses that wait
  counted again from the new level at once: the next step is worked out from there.
- **A louder level asked for in a walk nobody here began** is a raise that waits as well. The volume is
  first stopped where it is (`Paced::stop`), and the raise goes out once it stands. One that went out
  and is followed by a report too soon to be its own first step is taken back to wait the same way.
- **A write frees the line as it is handed over** (`Command::Watched`). Who waits for it is answered
  by the first report that comes closer, with where the level is and where it ends
  (`ValueObject::on_way`), while the next write goes out (`Task::underway`). A press that the device
  goes on without is answered "sent, not confirmed" (`Awaited::strayed`).
- **A command with a link of its own** has no one to go on after it, so it stays until reports have
  shown that the device took its write, twice the usual wait at most while the volume still moves.
  Where that was not seen it says "sent, not confirmed", never "done". One that waits for no answer
  keeps its link until the last write has had the time to get there (`Session::settle_pace`).
- **A walk is known by its steps.** A report that comes closer to the step on its way, by no more
  than there was time for since the last, is one of the walk, up to a second after that or after a
  write: one report may be lost. Any other is another hand's and ends it. Of a walk nothing outlives
  the link.
- **A walk that falls silent** may have gone on with its reports lost, or another hand stopped it. The
  session asks the device where it stands (`Paced::look`), and writes nothing on its own. A level that is
  asked for as the volume passes it is asked after in the same way before it is said to be there
  (`Session::passes`).
- **After a gap in the reports nobody knows where the volume goes** (`Paced::doubt`): two steps' reports
  or more were lost, or none comes any more. A change that no walk makes in the time since the last report
  is no gap but another hand's. A volume that has got to a level asked for says nothing there, which is no
  gap for the second it may take to set out for the last one. Until
  the volume is seen to stand, by two reports of the same
  level 0.7 seconds apart, or a new level is written, both levels count: the one read, and the one asked
  for last. `Session::heading` tells the second, and `Heading::goes_on_from` the lower of the two, which a
  press, a step and the guard of a raise go from; the guard of an unmute takes the louder one. No answer
  says "done" from a reading alone. A raise that waits is dropped where the first report shows the volume
  elsewhere than its walk would have taken it. A lowering the device never showed it took is written again
  for 10 seconds from when it went out, or from the last report that showed the volume moving above it, or
  going up. A raise behind another function's write waits for its answer for a second at most.
- **A step the device ignored on the way** and has gone past is gone back to once the walk is over,
  where it was asked for as such, was a raise, or took the place of a raise the device never took.
- **A climb waits for each step's walk**, so above three quarters of the range the volume rises by
  about two steps a second. While it is on, `on_way` in a reading or an event names the end of the
  climb and says so (`OnWay::climbs`); what steps the level goes on from the reading then, as a press
  ends the climb where the volume is.

The fake device plays all three (`FakeDevice::walk`, `deaf`, `quiet_same`), and
`bins/svolderd/src/device/tests/walk` tells it random stories of keys, buttons, bars, assistants, the
knob, a remote, another session, lost links, and late and lost reports, on a device whose steps, deaf
time and distance change from story to story. The judge knows what was asked for and when, and the
device's own level at every moment, and nothing of what svolder wrote.
