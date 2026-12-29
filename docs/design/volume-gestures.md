<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->
# One goal for the volume, and gestures by number

A front end that works a level out for itself has to believe something about where the volume is, and
over a slow or a dropped connection that belief is wrong: a press gets lost, counts twice, or goes
from a level that somebody else has left long ago. So a front end can leave the counting to the
daemon. It says what its hand did, each gesture with a number, and the daemon counts from the one goal
that every hand moves. The other ways in, which name a level or a step, are in
[the life of one volume change](volume-change.md); what they ask moves the same goal.

## The goal

The goal is where everything asked of the volume so far leaves it (`Task::volume_goal` in
`bins/svolderd/src/writer/gestures.rs`): the last write of it that waits in the line, else the target
of the climb that is on, else the step that is on its way, else the level the device reports, held to
the lowerings that wait outside the line. The knob is one of the hands: a level it leaves the volume
at is the goal, unless something asked later is still to come.

`Writer::goal` publishes it with a number that goes up with every change, and with the name of the
run, another one each time the daemon starts. So a front end that has two of them, one from an answer
and one from the stream, knows which is newer: of one run the higher number, and any of another run.
With the goal comes how far the gestures of each front end are taken (`VolumeHand`). A front end shows
the goal with its own gestures after that one on top, and never counts one twice, whichever message
came first.

## The gestures

`Writer::gestures` takes a list of them (`VolumeGestures` in
`crates/svolder-ipc/src/socket/protocol/gestures.rs`), each with the next number of its front end:

- **a press** of so many steps goes on from the goal, whoever moved it there. Two presses sent at once
  are two steps. One up at the cap or at the top goes nowhere, so one down after it is a step down.
- **a level** touched comes with the level the front end showed. One below that can only lower, as the
  hand meant it, wherever the volume is by then.
- **a hold and its pulls** are a drag. The volume goes with the pointer, until another hand has it
  lower than the pointer: from then on the pointer raises nothing, until it has come down to there
  (`Drag::moves`). After a pull that was not carried out the volume may stand where it was before that,
  or where the pull led; anywhere else below the pointer is another hand's doing (`Drag::left`). A pull
  whose hold the daemon does not know has not the volume either: a hand may have turned that down since.
- **a stop** leaves the volume where it was last read, or lets it go on down. Before the device has said
  where it stands on this link that is the level still shown, and with none shown a raise goes no further
  than its first step.
- **at most** is a level the volume is not to be above: what a page says to hold it to what it showed.

What the gestures of a list come to is one write in the line (`Sum`), and what comes while that waits
is added to it. It is counted again as it goes out, from the level the device reports by then
(`Task::rejudged`, `Task::first_again`): a knob turned meanwhile comes before the presses, and they go
on from there. A step that needs a climb climbs, by [the volume rule](volume-change.md).

**A gesture never brings back a raise that nothing has confirmed.** The write names the report of the
device it was counted from (`Look::word`), and the session looks once more just before it writes. Where
the device has said more by then, the session writes neither presses nor a level that would raise the
volume. The writer counts the same gestures again from what the device said, and they go out ahead of
every other write (`Task::work_out_again`). A level at or below the device's last word goes out as it is.

**A raise goes no higher than the newest word on the volume** (`Task::raise_over`). Every raise carries what
was known as it was asked for (`Sum::known`, `Pending::at`), whichever front end asked. Once the device
reports a level that is no doing of svolder's, another hand has moved the volume (`Task::turned`), and a
raise asked for before that is over, whether the knob went up or down. Its front end is told. A level named
after the turn goes where it was asked to, and a drag begins at the goal it was put down on. Presses made
after the raise still count: from the lower of the device's word and a write that nothing has confirmed yet
(`Task::stands` says where a level is while a write is unanswered). A report of an older level that comes
late reads like a hand's turn as well: the volume then stays quieter than asked, and the front end is told.

**A press down never raises the volume** (`Task::held_low`): whatever it was counted from, it is written no
higher than the lower of the device's word and svolder's last write, less its own steps.

**A raise that the actor has already is held to a lower level asked for since.** It may wait there for up to
two seconds for the answer to another write. Every later level brings down the most it may write
(`Command::Step`, `Task::note_most`), and the actor hands one above that back to be worked out again. One that
still waits in the line goes out no higher than the lowest level named behind it (`Task::held_behind`),
whichever front ends asked.

**Presses up that wait are over once a hand turns the volume down or stops it** (`Sum::named`), whichever
front end they are from. They are the level that the touch or the stop left of them from then on, and no steps
any more: from a knob that was turned lower meanwhile they raise nothing. Presses down that wait stay steps, and
count from the knob. "At most" is no hand turning down: it only holds the presses to its level.

**What was asked for before a stop raises the volume no more** (`Task::stopped`), a level as well as presses. A
stop leaves the volume at the lowest of the level last read, the one written last and the one it was going to.
What waits from before goes out no higher than that, and is over once a turn of the knob is heard of that was
not known as the volume was stopped, also one made before the raise was asked for.

What a stop or a touch down leaves of presses goes out as they do (`Sum::left`): where the device has yet to say
its level, the session holds it until then, and no power-off goes before it. A level that a front end names
waits in the writer instead, where a power-off goes before it ([known issues](../known-issues.md)).

**Presses after a lowering that is still owed go no higher than from there** (`Task::held_to_owed`),
wherever the device says the volume is by then: it may have said that from before that lowering. The rest
of what is owed stays so.

**A number is taken once.** A front end sends every gesture again that it has not heard was taken,
oldest first, and the daemon skips the ones it has (`Hands::take`). So a lost request, a lost answer
and two requests in the wrong order change nothing. A gesture left out of a later list is given up.
The goal tells of the last eight front ends that made one, as many as drags. The numbers of one that
others took the place of are known for longer than it can send one of them again (`KNOWN` in
`writer/hands.rs`): the page sends a gesture for ten seconds, and its last post is given the longest time
that anybody waits for the daemon, 60 seconds. Its drag is over. Of a front end the daemon does not know,
a list that does not begin with its first gesture may have been taken before the daemon was started, and
so may one that names another run: of those only what cannot raise the volume is done
(`VolumeMove::twice`), and the front end is told of the rest.

**The answer comes at once**, as soon as the gestures are taken and before the device has done
anything: the number of the last one taken, and the goal with them in it. What a gesture could not do
is told with the goal (`missed`), under its number, until its front end makes another.

## When the device does not take it

- **What lowers the volume is owed** (`Owed` in `bins/svolderd/src/writer/owed.rs`) from the moment it is
  taken until the device has said that the volume is there, something newer raises it, or its front end is
  told. There is one record for all front ends: how low (`Below`: so many steps down, no higher than this,
  or both in their order), whose it is, and since when. One function says what becomes of it
  (`Task::settle_owed`), after everything that happens. So it holds as well where the volume is there
  already by what the daemon knows: the device's session may have heard of a turn that nobody else has yet.
  At the bottom, where nobody can ask for less, it is written also with no other write out, unless the
  device is off (`Task::holds_down`).
- **It is written again** where the write is lost, on this link or with it, and the volume reads what it
  may have stood at without that write (`Last::over`), or was lowered again since it went out. Where it reads
  something else, a hand has moved it since. That hand came last, so nothing is written, and every front
  end that lowered it is told.
- **Whoever lowers the volume further** takes what is owed down with it, once the device has that write. A
  raise by any front end ends what is owed before it, and nobody is told of that.
- **After ten seconds** (`LOWERING_KEPT`), counted from the last lowering, it is given up and its front ends
  are told why. A volume on its way there, a Kara's, has ten seconds from its last word. A power-off gives it
  up at once.
- **A device that is back and says nothing** gets a level after `LEVEL_WAIT`, 2 seconds, as from every
  front end, if the volume last read is above it: a lowering is not to wait longer. Steps down, and a
  level that is no lower than the one last read, wait for the device's word (`Task::await_level`).
- **A raise is refused** without a connection. Where the link breaks under a climb, or nothing confirms one
  of its steps, every front end whose gestures the climb was for is told (`Task::miss_climb`).
- **Before the device has said where its volume stands**, a press down waits until it has. A press up is
  refused with a message, unless it takes back a press down that waits. So is a drag upwards. A
  write that went into the line before such a lowering is counted again with it before it goes out
  (`Task::take_lowerings`), and what is owed is ordered by when each was asked for (`Owed::asked`): a raise
  from before the lowering never takes its place.
- **A write that nothing confirms** may have reached the device or not. The goal holds all the same, for
  as long as the device says nothing: what was asked before and what is asked next come to the same
  level either way. The daemon asks the device for its readings then, and what it says is where the
  next gesture goes on from. The other ways in count from the lower of the two instead ("A step whose
  echo is lost" in [the life of one volume change](volume-change.md)). Where one of them goes over a
  raise that nothing confirms, the raise is told as not confirmed.

## The web page

`web/core/volume-hand.js` is the one way from a hand on the page to the daemon. Each button, key, notch,
touch and pull of every theme and of the Device controls popup is one call of `core.actions`
(`pressVolume`, `setVolume`, `holdVolume`, `pullVolume`, `stopClimb`), and each call one gesture. The
page makes a name up at each load and numbers from 1.

- **What is drawn** is the goal told last with the page's gestures after it on top
  (`core.volume.step`): what a press does is on the screen at once, and a wrong picture lasts until
  the daemon's next word. Only Paper's needle and Signal's knob stay under a finger that rests on
  them, until it moves or lets go. The page counts as the daemon does
  (`web/core/volume-gestures.js`), and one table of cases holds the two to each other
  (`node/fixtures/volume-cases.json`).
- **A post carries every gesture without an answer**, the oldest first. At most two are out, since a
  browser has six connections to one server and the streams take some; what is made meanwhile goes with
  the next. A drag has one out, and only its newest step goes with the next. A post without an answer
  for two seconds is not waited for any longer, and one that failed is sent again at once, then every
  two seconds. None is longer than the daemon takes (`POST_MAX`): the oldest go first then, and the rest
  with the next.
- **Gestures name the run they were made in.** One that may raise and was made before the page had heard
  of any goal is sent once, for the daemon could not tell a second one from the first.
- **The page lets go** as its stream is lost, as it is hidden or left, and as another device is shown:
  nobody sees any more what a gesture does. What has no answer then becomes one gesture, no higher than
  what was drawn. It raises nothing, so it may be sent twice, also by a post that outlives the page. A raise
  among what was let go of as the stream was lost is told like one without an answer: once no post with it
  is under way, or once the daemon's goal is lower than it was to take the volume.
- **Without an answer** the gestures are sent for ten seconds, as long as the daemon keeps a lowering.
  Then the page says that the volume may not be lower. While the page has no stream, a raise is refused
  with a message.
- **A raise that was given up may be done yet**: its post is still under way, or arrived and only the
  answer was lost. So the page sends one more gesture after it, no higher than what is drawn without that
  raise, for ten seconds, or ahead of the next gesture made (`takeBack` in `web/core/volume-hand.js`). What
  still waits goes behind that under new numbers, so an old post that comes in after it counts for nothing.
  A raise that svolderd refused in one post while another with it is under way is taken back the same way,
  and so is one let go of once the hand makes its next gesture.
- **A raise is too late** once the daemon's goal says that another hand turned the volume down while a
  touch at a higher level waits: that hand came after the touch by all the page knows, and the touch would
  go over it. Presses and a drag still count from the lower goal. So is any raise older than the ten
  seconds by the clock, which goes on while the computer sleeps and the page's timers stand still. The
  page lets go of these and says that svolder did not answer. A lowering stays, however old.
- **What the daemon could not do** (`missed`) is said once, as every refusal is.
- **A daemon from before the gestures** answers that it knows no such address. A page meets one where the
  daemon was replaced by an older one under it. It asks for a lower level the way that daemon knows,
  no raise, and loads itself again: that daemon's own page does the rest.

The computer's volume has none of this: it is asked for by level (`web/core/volume-ask.js`).

## Limits

A knob turned while the device's answer to a write is awaited is read by the session, which hands it on
only with that answer. Until then the goal is counted from the write, not from the knob. Presses that
need a climb of their own end with it where the knob ends that climb: the volume is then lower than
asked, never higher.

A lowering, a stop's too, that waits for its turn is not held back for a knob turned up in that moment,
and is written over it: nothing says in time which hand came last.

A climb ends at a step that the device does not confirm, as any climb does, and what is left of the
gestures it was for is not done; their front ends are told. Nor is a raise done that a Kara answered and
did not hear: its session does not turn the volume up again by itself. The goal says so, with no word to
the front end.

A press or a level from another front end goes on from the gestures that wait, or takes their place, as
it would with that front end's own. What is owed stays owed until that write is out. On the Kara, whose own
pacing writes a lowering until the level is there, a knob turned during that is written over
([known issues](../known-issues.md)).
