// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Level bars that take the mouse, and the volume's glide.
//!
//! A left press on a level's bar (the Controls pane's Volume and Balance, the Loudness bar on the
//! Tone pane and in the tone-control screen's header) focuses its row and sets the value the
//! pressed cell stands for ([`value_at`]); dragging goes on setting the value under the pointer,
//! clamped at both ends, wherever the pointer is, until the button is let go ([`BarDrag`]).
//!
//! A bar drag paces its writes as the tone curve's drag does ([`super::curve_drag`]): while a write
//! to the function is unanswered ([`super::Readings::pending`]), the newest step is held, only
//! the latest kept, and sent once the device answers or the wait runs out ([`confirmed`]); the
//! release always writes the value it lets go on.
//!
//! The Volume never jumps loudly. A raise above [`safety::SAFE_FRACTION`] of its range goes only
//! through a [`VolumeClimb`], whose base is what the device last confirmed: the volume is written
//! up to [`safety::SAFE_FRACTION`] at once, then climbs one raw step above the last Volume reading
//! the device sent, never faster than a tenth of the range per second ([`App::tick`] pays out the
//! credit for each step). The clock gives no head start: while the device is silent the credit
//! stops at a step and a half, and a late answer resumes the climb from the answered value, one
//! step above it. A Volume step above [`safety::SAFE_FRACTION`] and above the reading is never held
//! for later: it becomes, or steers, the climb's target. Every path that writes a held step (an
//! answer, the wait running out, a key, the release) judges it again against the reading and writes
//! nothing that breaks the rule. Lowering, and raising to [`safety::SAFE_FRACTION`] or below, is
//! instant. Any key stops the climb where it is, a lower click or drag clears it, and a reading
//! that is not the last step written ends it (the volume was changed from somewhere else, or an
//! older value arrived late, and the climb does not carry on from a value it did not write). A
//! device that reads itself muted or off is not climbed on ([`silent`]).
//!
//! A lowering whose answer was lost, or that was refused, leaves it open where the volume is: at the
//! level asked for, or still at the louder reading. A raise from there writes that level again
//! first, which is no raise to the daemon, and climbs from its answer ([`unconfirmed`]).
//!
//! A Volume reading kept from before a lost link is no base for either: the knob may have been
//! turned since. [`safety::SAFE_FRACTION`] or below is written as it is; a value above it writes
//! [`safety::SAFE_FRACTION`] first, and climbs on only when it is above the kept reading too, since
//! a press at or below what the bar shows was meant as a lowering ([`meant`]).
//!
//! Nor does a drag down undo another hand's: once the Volume reads anything but where the drag has
//! it, what the pointer asks for at or below where the drag began goes no higher than that
//! ([`meant`]). A bar held above the Volume as another hand lowers it counts as begun where the
//! pointer stands then, so letting go there raises nothing. The late echo of a step of its own does
//! not lift that ([`App::heard_at`]).
//!
//! A device that comes back on, or on a new link, reads as it did before until it says where the
//! Volume stands. A lowering asked for until then waits, in the daemon or the direct link, and is
//! written only below the level the device says; the bar goes on as from there, and never above
//! that level while it is held ([`BarDrag::ceiling`]).
//!
//! What another front end has asked for reaches the app only as a reading, after it. So every step
//! above [`safety::SAFE_FRACTION`], and every lowering, goes out with the value it was worked out
//! from ([`Intent::SetFrom`]). The daemon writes such a raise only while that value still holds and
//! nothing has muted the device: a step already on its way never undoes someone else's lowering or
//! mute. A lowering is held to a deeper one, and is no write at all where the device reads lower by
//! then.
//!
//! A device may walk its Volume a step at a time and report each. Where the level is on its way to
//! stands for its reading in all of this ([`App::ends_raw`]), so no step of the walk is another
//! hand's, and a climb waits for the end of it.

use std::time::{Duration, Instant};

use crossterm::event::{MouseButton, MouseEvent, MouseEventKind};
use ratatui::layout::Rect;
use svolder_profiles::safety::{self, Climb, Motion, Rules, Situation, Step};
use svolder_profiles::{ControlKind, roles};
use svolder_proto::FunctionId;

use super::{App, Intent, LOUDNESS_MAX, Pane};
use crate::tui::mouse::Hit;

/// Which level bar a hit or a drag is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bar {
    /// The bar of this row of the Controls pane, an index [`Hit::Level`] shares.
    Row(usize),
    /// The tone control's Loudness bar, wherever it is drawn.
    Loudness,
    /// The computer's Loudness strength bar: its value is the controller's, not a function's.
    Ld,
}

impl Bar {
    /// The hit the bar's cells are drawn as.
    pub(crate) fn hit(self) -> Hit {
        match self {
            Bar::Row(row) => Hit::LevelBar(row),
            Bar::Loudness => Hit::LoudnessBar,
            Bar::Ld => Hit::LdBar,
        }
    }
}

/// How a bar draws a value, which is how a cell is read back as one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Model {
    /// A bar filled from the left: a cell stands for the value at its middle ([`value_at`]).
    Fill,
    /// A track with a marker on one cell, as Balance draws: the cells run from the range's
    /// minimum to its maximum ([`marker_at`]).
    Marker,
}

/// What a bar sets: the function, its range and how it is written.
struct Spec {
    /// The function the bar's value is read from and written to.
    id: FunctionId,
    /// The lowest and highest raw value.
    range: (i64, i64),
    /// How the bar draws a value.
    model: Model,
    /// Whether this is the Volume, whose raises glide.
    volume: bool,
    /// The key a write names the control by; `None` for the Loudness, which the tone control
    /// writes ([`App::loudness_intent`]).
    key: Option<String>,
}

/// A bar held by a press, until its button is let go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BarDrag {
    /// The bar being dragged.
    pub(in crate::tui) bar: Bar,
    /// The function it sets; none for the computer's strength bar, which the controller owns.
    id: Option<FunctionId>,
    /// The step the pointer asked of it last that has not been written yet: held while a write
    /// to the function is unanswered, the latest one kept.
    held: Option<i64>,
    /// The value the pointer last asked for, which a release lets go on where it has no cell of
    /// its own.
    last: Option<i64>,
    /// The Volume's reading kept from before the link, when the bar was held on one: what the
    /// pointer asks for at or below it is a lowering, for as long as the bar is held ([`meant`]).
    kept: Option<i64>,
    /// Where the drag began: what the function read as the bar was pressed, or where the pointer
    /// stood as another hand lowered it, if that is higher. What the pointer asks for at or below
    /// it never goes above another hand's lower level ([`meant`]).
    start: Option<i64>,
    /// The level this hand has the function at: what the device last reported as the bar was
    /// pressed, and then each step sent once the device reads it ([`App::heard_at`]); `None` once
    /// another hand has moved it.
    level: Option<i64>,
    /// The level another hand has moved the function to since the bar was pressed, until this hand
    /// has it lower: what the pointer asks for at or below `start` goes no higher than that
    /// ([`meant`]).
    other: Option<i64>,
    /// Whether the pointer has asked for less than `other` since that was read.
    below: bool,
    /// What the device said the Volume is at as a step of this bar waited for that: what the
    /// pointer asks for goes no higher for as long as the bar is held.
    ceiling: Option<i64>,
    /// Whether the computer's strength bar has had a value written to the controller since the
    /// press: a press on the value it stands at writes nothing.
    heard: bool,
}

/// The Volume climbing to a target it is not allowed to jump to.
#[derive(Debug, Clone, PartialEq)]
pub struct VolumeClimb {
    /// The Volume's function.
    id: FunctionId,
    /// The climb: its target, its credit and the step it last wrote.
    climb: Climb,
    /// The moment the credit was last paid up to.
    at: Instant,
}

impl VolumeClimb {
    /// The raw value the climb is heading for.
    pub(crate) fn target(&self) -> i64 {
        self.climb.target()
    }

    /// The function the climb is on.
    pub(crate) fn id(&self) -> FunctionId {
        self.id
    }

    /// Pay out the credit of the time up to `now` along a climb of `span` raw steps of range.
    fn advance(&mut self, now: Instant, span: i64) {
        self.climb
            .advance(now.saturating_duration_since(self.at), span);
        self.at = now;
    }
}

impl App {
    /// Move the Volume's climb on to `now`, along the range the profile gives the Volume.
    pub(super) fn advance_climb(&mut self, now: Instant) {
        let span = self
            .volume()
            .and_then(|volume| volume.range)
            .map_or(0, |(min, max)| max - min);
        if let Some(climb) = self.pointer.climb.as_mut() {
            climb.advance(now, span);
        }
    }

    /// The raw value the bar of function `id` draws at while a drag holds it, with no easing: the
    /// value the pointer asked for, or for the Volume climbing, the step last asked of the device
    /// (the target is drawn dim beside it). `None` when no drag holds the bar.
    pub(crate) fn dragged_raw(&self, id: FunctionId) -> Option<i64> {
        let drag = self
            .pointer
            .bar_drag
            .as_ref()
            .filter(|drag| drag.id == Some(id))?;
        match self.pointer.climb.as_ref().filter(|climb| climb.id == id) {
            Some(climb) => self.planned_raw(climb.id),
            None => drag.last,
        }
    }

    /// The device says function `id` is at `raw`, or on its way there. Where that is a step sent to the Volume, it is this
    /// hand's, and so is a level said again; anything else is another hand's, and ends a climb that
    /// is on. Another hand's level stands until the pointer has gone below it and the device with
    /// it: a step of a held bar that lands above it was on its way before that hand moved it, and
    /// one that lands below it with the pointer above is an earlier level of that hand's, written
    /// back. Where it is a lowering, the value the pointer stands at was asked for before it, and
    /// is no raise from there.
    ///
    /// Where a step waited for the device to say so, that step goes out now if it is lower and no
    /// other went out in its place, and is this hand's as any other step sent.
    pub(super) fn heard_at(&mut self, id: FunctionId, raw: i64) {
        if self.volume().is_none_or(|volume| volume.id != id) {
            return;
        }
        let before = self.ends_raw(id);
        if let Some(waited) = self.pointer.waiting.take()
            && self.now < waited.until
        {
            let held = self.pointer.bar_drag.as_mut();
            if let Some(drag) = held.filter(|drag| drag.id == Some(id)) {
                drag.ceiling = Some(raw);
            }
            if waited.raw < raw && !self.readings.sent.contains_key(&id) {
                self.expect_level(id, waited.raw);
                self.readings.sent.insert(id, waited.raw);
                self.pointer.wrote.push_back(waited.raw);
            }
        }
        let own = self.pointer.wrote.iter().position(|&step| step == raw);
        if let Some(own) = own {
            self.pointer.wrote.remove(own);
        } else if before.is_some_and(|before| before != raw) {
            // The echo of the climb's last step may come yet, and is no reason to go on.
            self.pointer.climb = None;
        }
        let held = self.pointer.bar_drag.as_mut();
        let Some(drag) = held.filter(|drag| drag.id == Some(id)) else {
            return;
        };
        if own.is_some() {
            drag.level = Some(raw);
            drag.other = drag.other.filter(|&other| other <= raw || !drag.below);
        } else if drag.level != Some(raw) {
            // A refresh has let go of the reading before it, and a lost link's is none to go by.
            let before = before.or(drag.level).or(drag.other);
            if before.is_some_and(|before| raw < before) {
                drag.start = drag.start.max(drag.last);
            }
            drag.level = None;
            drag.other = Some(raw);
            drag.below = false;
        }
    }

    /// Whether the Volume is climbing at `now`, which keeps the loop on its fast tick.
    pub fn climbing(&self) -> bool {
        self.pointer.climb.is_some()
    }
}

/// The value the middle of the cell at column `cell` stands for on a bar drawn across `bar`
/// that fills from `min` to `max`, as the nearest raw value held inside the range: a column left of
/// the bar is `min` and one right of it `max`.
fn value_at(cell: u16, bar: Rect, min: i64, max: i64) -> i64 {
    let width = i64::from(bar.width);
    let span = max.saturating_sub(min);
    if width == 0 || span <= 0 || cell < bar.x {
        return min;
    }
    let at = i64::from(cell - bar.x);
    if at >= width {
        return max;
    }
    // The middle of cell `at` is (2 * at + 1) / (2 * width) of the way along, rounded to the
    // nearest raw step.
    let twice = (2 * at + 1).saturating_mul(span);
    let raw = min + (twice + width) / (2 * width);
    raw.clamp(min, max)
}

/// The value the cell at column `cell` stands for on a track drawn across `bar` that puts a
/// marker on one cell, the first for `min` and the last for `max` (Balance's): the first step
/// whose marker is drawn on the cell, held inside the range.
fn marker_at(cell: u16, bar: Rect, min: i64, max: i64) -> i64 {
    let width = i64::from(bar.width);
    let span = max.saturating_sub(min);
    if width <= 1 || span <= 0 || cell < bar.x {
        return min;
    }
    let at = i64::from(cell - bar.x).min(width - 1);
    let last = width - 1;
    // Rounded up: the marker is drawn at the floor of its step's place, so the step that puts it
    // on this cell is the first one that reaches it.
    let raw = min + (at * span + last - 1) / last;
    raw.clamp(min, max)
}

/// What the bar `bar` sets, or `None` for a bar the app has no control for.
fn spec(app: &App, bar: Bar) -> Option<Spec> {
    match bar {
        Bar::Row(row) => {
            let control = app.rows().get(row)?.control;
            let range = control.range?;
            (control.kind == ControlKind::Level).then(|| Spec {
                id: control.id,
                range,
                model: match control.center {
                    Some(_) => Model::Marker,
                    None => Model::Fill,
                },
                volume: app.volume().is_some_and(|volume| volume.id == control.id),
                key: Some(control.key.clone()),
            })
        }
        Bar::Ld => None,
        Bar::Loudness => Some(Spec {
            id: app.profile.eq.as_ref()?.loudness_id(),
            range: (0, LOUDNESS_MAX),
            model: Model::Fill,
            volume: false,
            key: None,
        }),
    }
}

/// What the held bar `drag` sets, or `None` for a bar that is not the control it was pressed on.
fn drag_spec(app: &App, drag: &BarDrag) -> Option<Spec> {
    spec(app, drag.bar).filter(|spec| Some(spec.id) == drag.id)
}

/// Whether `want` may be asked of the Volume now without the climb: at or below
/// [`safety::SAFE_FRACTION`] of the range, or not above the [`base`], the lower of the last reading
/// the device sent and the last value sent to it. Anything else is a raise that only the climb
/// makes, one step above the base at a time.
fn permitted(app: &App, spec: &Spec, want: i64) -> bool {
    safety::lands_at_once(spec.range, base(app, spec.id), want)
}

/// The value a raise of the Volume is judged from: the lower of the last reading and the last
/// value a write asked for, so a lowering not yet confirmed (or whose echo was lost) is never
/// undone by the older, louder reading.
fn base(app: &App, id: FunctionId) -> Option<i64> {
    let reading = app.ends_raw(id)?;
    Some(
        app.readings
            .sent
            .get(&id)
            .map_or(reading, |&sent| sent.min(reading)),
    )
}

/// What the Volume sets, or `None` for a device without one.
fn volume_spec(app: &App) -> Option<Spec> {
    let control = app.volume()?;
    Some(Spec {
        id: control.id,
        range: control.range?,
        model: Model::Fill,
        volume: true,
        key: Some(control.key.clone()),
    })
}

/// The value column `col` of a bar drawn across `area` stands for.
fn value_for(spec: &Spec, area: Rect, col: u16) -> i64 {
    let (min, max) = spec.range;
    match spec.model {
        Model::Fill => value_at(col, area, min, max),
        Model::Marker => marker_at(col, area, min, max),
    }
}

/// Whether the device reads its output muted (a toggle that mutes it, on) or off (a toggle that
/// powers it, off).
fn silent(app: &App) -> bool {
    app.profile.controls.iter().any(|control| {
        app.readings.values.get(&control.id).is_some_and(|reading| {
            let on = reading.value.reads_true();
            (control.mutes_output && on) || (control.powers_output && !on)
        })
    })
}

/// Whether the step `raw` of the Volume is a lowering: no louder than its [`base`], or, with
/// nothing reported on this link, than the kept reading, where it is no climb's step.
fn lowers(app: &App, spec: &Spec, raw: i64) -> bool {
    let kept = || app.kept_raw(spec.id).filter(|_| !app.climbing());
    base(app, spec.id)
        .or_else(kept)
        .is_some_and(|from| raw <= from)
}

/// Whether a step of the bar is the Volume's and waits for the device to say where that stands.
fn waits(app: &App, spec: &Spec) -> bool {
    let waiting = app.pointer.waiting;
    spec.volume && waiting.is_some_and(|waiting| app.now < waiting.until)
}

/// The write that sets the bar's function to `raw`, noted as asked for ([`App::planned_raw`]). A
/// step of the Volume that is a lowering, or above [`safety::SAFE_FRACTION`], goes with the value
/// it was worked out from. While a step waits any other goes as a lowering too, so that it waits as
/// well: nothing says yet what it would be a raise from.
fn write(app: &mut App, spec: &Spec, raw: i64) -> Intent {
    let loud = raw > safety::safe_step(spec.range);
    let waits = waits(app, spec);
    let named = spec.volume && (waits || loud || lowers(app, spec, raw));
    let from = base(app, spec.id).unwrap_or(raw);
    let intent = match &spec.key {
        Some(key) if named => Intent::SetFrom {
            key: key.clone(),
            raw,
            from: if waits { from.max(raw) } else { from },
        },
        Some(key) => Intent::Set {
            key: key.clone(),
            value: raw.to_string(),
            step: 1,
        },
        None => match app.profile.eq.as_ref() {
            Some(eq) => app.loudness_intent(eq, raw),
            None => Intent::Refresh,
        },
    };
    app.expect_level(spec.id, raw);
    app.readings.sent.insert(spec.id, raw);
    if spec.volume {
        app.pointer.wrote.push_back(raw);
    }
    intent
}

/// A left press at column `col` of the bar `bar`, drawn across `area`: focus its row, hold the
/// bar, and set the value the cell stands for.
pub(in crate::tui) fn press(app: &mut App, bar: Bar, area: Rect, col: u16) -> Vec<Intent> {
    if bar == Bar::Ld {
        app.focus_ld(super::Ld::Strength);
        app.pointer.bar_drag = Some(BarDrag {
            bar,
            id: None,
            held: None,
            last: None,
            kept: None,
            start: None,
            level: None,
            other: None,
            below: false,
            ceiling: None,
            heard: false,
        });
        return to(app, area, col);
    }
    let Some(spec) = spec(app, bar) else {
        return Vec::new();
    };
    match bar {
        Bar::Row(row) => app.focus(Pane::Controls, row),
        Bar::Loudness => app.focus_loudness(),
        Bar::Ld => {}
    }
    if spec.volume {
        app.pointer.hold_bar();
    }
    if spec.volume && !app.readings.pending.contains_key(&spec.id) {
        // Every step sent before has been read, or is waited for no longer.
        app.pointer.wrote.clear();
    }
    app.pointer.bar_drag = Some(BarDrag {
        bar,
        id: Some(spec.id),
        held: None,
        last: None,
        kept: None,
        start: app.raw_of(spec.id).max(app.ends_raw(spec.id)),
        level: app.ends_raw(spec.id),
        other: None,
        below: false,
        ceiling: None,
        heard: false,
    });
    to(app, area, col)
}

/// Whether a press at column `col` of the bar `bar`, drawn across `area`, asks the Volume for
/// more than its level: what it reads, or where it is on its way to, whichever is lower.
pub(in crate::tui) fn raises(app: &App, bar: Bar, area: Rect, col: u16) -> bool {
    spec(app, bar)
        .filter(|spec| spec.volume)
        .is_some_and(|spec| {
            let level = app.raw_of(spec.id).into_iter().chain(app.ends_raw(spec.id));
            level
                .min()
                .is_some_and(|level| value_for(&spec, area, col) > level)
        })
}

/// Drag the held bar to column `col` of the bar drawn across `area`, and answer the writes that
/// takes now: the value under the pointer if the device has answered every write to the function,
/// and otherwise nothing, the step held instead. Nothing without a bar held.
pub(in crate::tui) fn to(app: &mut App, area: Rect, col: u16) -> Vec<Intent> {
    let Some(mut drag) = app.pointer.bar_drag.take() else {
        return Vec::new();
    };
    if drag.bar == Bar::Ld {
        return ld_to(app, drag, area, col);
    }
    let Some(spec) = drag_spec(app, &drag) else {
        return Vec::new();
    };
    let want = value_for(&spec, area, col);
    if rests(app, &spec, &drag, want) {
        app.pointer.bar_drag = Some(drag);
        return Vec::new();
    }
    drag.last = Some(want);
    let want = meant(app, &spec, &mut drag, want);
    let writes = aim(app, &spec, &mut drag.held, want, false);
    app.pointer.bar_drag = Some(drag);
    writes
}

/// The computer's strength bar dragged to column `col`: the value under the pointer (past
/// either end the end), heard but not saved, and only when it is not the one asked last.
fn ld_to(app: &mut App, mut drag: BarDrag, area: Rect, col: u16) -> Vec<Intent> {
    // A press on the value it stands at asks nothing.
    let writes = match app.ld_strength_at(super::computer_loudness::bar_fraction(area, col)) {
        Some(value) if drag.last != Some(value as i64) => {
            drag.last = Some(value as i64);
            match !drag.heard && app.ld_strength_now() == Some(value) {
                true => Vec::new(),
                false => {
                    drag.heard = true;
                    app.ld_strength_drag(value, false)
                }
            }
        }
        _ => Vec::new(),
    };
    app.pointer.bar_drag = Some(drag);
    writes
}

/// The computer's strength bar let go: the value last asked for is written once more, saved.
fn ld_end(app: &mut App, drag: &BarDrag, end: Option<(Rect, u16)>) -> Vec<Intent> {
    let value = match end {
        Some((area, col)) => app.ld_strength_at(super::computer_loudness::bar_fraction(area, col)),
        None => drag.last.map(|last| last as f64),
    };
    match value {
        // nothing was heard and nothing changes: a click on the value it already stands at
        Some(value) if !drag.heard && app.ld_strength_now() == Some(value) => Vec::new(),
        Some(value) => app.ld_strength_drag(value, true),
        None => Vec::new(),
    }
}

/// What the held bar `drag` asks for with `want` under its pointer: `want` itself, but for the
/// Volume in two cases. Where another hand has turned it since the bar was pressed, a value at or
/// below where the drag began ([`BarDrag::start`]) is at most that hand's level: it is no raise
/// from there until the pointer has gone below it, or above where the drag began. Held on a reading
/// kept from before the link, a value at or below that reading is asked for as a lowering, and is
/// at most the higher of [`safety::safe_step`] and what the device has reported by now. A drag
/// never climbs past those on the way down. Nothing goes above [`BarDrag::ceiling`].
fn meant(app: &App, spec: &Spec, drag: &mut BarDrag, want: i64) -> i64 {
    if !spec.volume {
        return want;
    }
    let want = drag.ceiling.map_or(want, |ceiling| want.min(ceiling));
    if Some(want) > drag.start {
        drag.other = None;
    }
    drag.below |= drag.other.is_some_and(|other| want < other);
    let want = drag.other.map_or(want, |other| want.min(other));
    drag.kept = app.kept_raw(spec.id).or(drag.kept);
    match drag.kept {
        Some(kept) if want <= kept => {
            let safe = safety::safe_step(spec.range);
            want.min(base(app, spec.id).map_or(safe, |base| base.max(safe)))
        }
        _ => want,
    }
}

/// Whether the pointer of the held bar `drag`, at `want`, asks for nothing: it stands where it
/// stood as another hand's level came, and a louder step of the bar's was not read before that. The
/// step lands yet, or was turned down since: only a pointer that moves asks for a raise over that
/// level.
fn rests(app: &App, spec: &Spec, drag: &BarDrag, want: i64) -> bool {
    let unread = |other| app.pointer.wrote.iter().any(|&step| step > other);
    spec.volume
        && drag.last == Some(want)
        && Some(want) > drag.start
        && drag.other.is_some_and(unread)
}

/// Ask for `want` of the bar's function: the Volume through the climb where `want` is above
/// what it may jump to, everything else as a step paced by the device's answers. `forced` writes
/// a step even while the device has not answered the one before it.
fn aim(app: &mut App, spec: &Spec, held: &mut Option<i64>, want: i64, forced: bool) -> Vec<Intent> {
    if spec.volume && outruns_level(app, spec, want) {
        *held = Some(want);
        return Vec::new();
    }
    if waits(app, spec) {
        return instant(app, spec, held, want, forced);
    }
    if spec.volume {
        // A volume that has not been read at all is not raised from, or lowered blind.
        let motion = app.volume().map(|volume| {
            let situation = Situation {
                reading: app.ends_raw(spec.id),
                kept: app.kept_raw(spec.id),
                base: base(app, spec.id),
                floor_db: None,
                asked_db: None,
            };
            safety::judge(volume, &situation, want, &Rules::tui()).motion
        });
        match motion {
            None | Some(Motion::Nothing) => return Vec::new(),
            Some(Motion::Glide { first, .. }) => {
                return climb_toward(app, spec, held, want, first);
            }
            Some(Motion::Now(step)) => {
                app.pointer.climb = None;
                return instant(app, spec, held, step, forced);
            }
        }
    }
    instant(app, spec, held, want, forced)
}

/// Whether the volume `want` would be a raise from a step sent since another one began to wait for
/// the device to say where the Volume stands: the one who writes has heard that, for the step went
/// out, and the app is yet to read it. Until then nothing says how high the bar may go
/// ([`BarDrag::ceiling`]).
fn outruns_level(app: &App, spec: &Spec, want: i64) -> bool {
    let sent = app.readings.sent.get(&spec.id);
    waits(app, spec) && sent.is_some_and(|&sent| want > sent)
}

/// Write `want` now, or hold it while a write to the function is unanswered (and `forced` is not
/// set), replacing any step held before. Nothing for a step the function is on, or on its way to,
/// already; but a step below the last one sent is always written, for that one may have reached the
/// device with its answer lost. While a step waits for the device to say where the Volume stands,
/// any other one is written, to take its place.
fn instant(
    app: &mut App,
    spec: &Spec,
    held: &mut Option<i64>,
    want: i64,
    forced: bool,
) -> Vec<Intent> {
    *held = None;
    if waits(app, spec) {
        let waiting = app.pointer.waiting.map(|waiting| waiting.raw);
        return match waiting == Some(want) {
            true => Vec::new(),
            false => vec![write(app, spec, want)],
        };
    }
    let louder_sent = app
        .readings
        .sent
        .get(&spec.id)
        .is_some_and(|&sent| sent > want);
    if app.planned_raw(spec.id) == Some(want) && !louder_sent {
        return Vec::new();
    }
    if app.readings.pending.contains_key(&spec.id) && !forced {
        *held = Some(want);
        return Vec::new();
    }
    vec![write(app, spec, want)]
}

/// Start or steer the Volume's climb toward `want`, a raise [`permitted`] does not allow, and
/// answer the write that takes now. The step is never held for later: it is the climb's target.
/// With nothing reported on this link and nothing asked for, `first` is written now, and the climb
/// goes on from there; with a lowering asked for that the device has not confirmed
/// ([`unconfirmed`]), that level is written again and climbed from.
fn climb_toward(
    app: &mut App,
    spec: &Spec,
    held: &mut Option<i64>,
    want: i64,
    first: Option<i64>,
) -> Vec<Intent> {
    *held = None;
    let planned = app.planned_raw(spec.id);
    let now = match planned {
        Some(_) => unconfirmed(app, spec),
        None => first,
    };
    if let Some(level) = now {
        app.pointer.climb = Some(VolumeClimb {
            id: spec.id,
            climb: Climb::start(want, level),
            at: app.now,
        });
        return vec![write(app, spec, level)];
    }
    let Some(planned) = planned else {
        return Vec::new();
    };
    match app
        .pointer
        .climb
        .as_mut()
        .filter(|climb| climb.id == spec.id)
    {
        Some(climb) => climb.climb.steer(want),
        None => {
            app.pointer.climb = Some(VolumeClimb {
                id: spec.id,
                climb: Climb::start(want, planned),
                at: app.now,
            });
        }
    }
    flush_climb(app)
}

/// The level of [`safety::SAFE_FRACTION`] or above that the Volume was last lowered to, while the
/// device reads louder and nothing is on its way: the lowering's answer was lost, or the lowering
/// itself. No step goes up from either level, since the volume may be at the other; the lowering
/// written again says where it is.
fn unconfirmed(app: &App, spec: &Spec) -> Option<i64> {
    if app.readings.pending.contains_key(&spec.id) {
        return None;
    }
    let reading = app.ends_raw(spec.id)?;
    base(app, spec.id).filter(|base| (safety::safe_step(spec.range)..reading).contains(base))
}

/// The climb's next step ([`Climb::next`]), if the device has answered the writes before it. Below
/// [`safety::SAFE_FRACTION`] of the range it is [`safety::safe_step`] itself, at once. Above, it is
/// one step above the last reading the device sent, once the rate has paid for the step
/// ([`safety::CREDIT_CAP`]), held at the target. While the level is on its way nothing is written. A
/// reading that is not the last step written ends
/// the climb, and so does writing its target. On a [`silent`] device only the step up to
/// [`safety::SAFE_FRACTION`] is written, and the climb ends there.
fn flush_climb(app: &mut App) -> Vec<Intent> {
    let Some(mut climb) = app.pointer.climb.clone() else {
        return Vec::new();
    };
    let Some(spec) = volume_spec(app).filter(|spec| spec.id == climb.id) else {
        app.pointer.climb = None;
        return Vec::new();
    };
    let pending = app.readings.pending.contains_key(&climb.id) || app.on_way(climb.id).is_some();
    let reading = app.ends_raw(climb.id);
    let base = base(app, climb.id);
    let safe = safety::safe_step(spec.range);
    let silent = silent(app);
    if silent && base.is_none_or(|base| base >= safe) {
        app.pointer.climb = None;
        return Vec::new();
    }
    match climb.climb.next(reading, base, pending, safe) {
        Step::Wait => {
            app.pointer.climb = Some(climb);
            Vec::new()
        }
        Step::Done | Step::Broken => {
            app.pointer.climb = None;
            Vec::new()
        }
        Step::Write(step) => {
            let intent = write(app, &spec, step);
            app.pointer.climb = (!silent && !climb.climb.reached()).then_some(climb);
            vec![intent]
        }
    }
}

/// The pace raises of the Volume keep above [`safety::SAFE_FRACTION`] of its range, from the keys
/// and the wheel alike: the glide's own rate, so a key held down climbs no faster than a bar's
/// glide. Its credit is its own, not the bar's: bar drags interleaved with wheel notches can
/// approach twice the glide's rate. The writes go out without waiting for their echoes, so the
/// raises sent that the reading does not show yet count as well as the reading: a rise of the
/// reading covers that many of them, and a fall forgets them.
#[derive(Debug, Clone, PartialEq)]
pub struct StepPace {
    /// The steps paid for and not spent.
    credit: safety::Credit,
    /// The moment the credit was last paid up to.
    at: Instant,
    /// The raises let through that the reading has not shown yet: steps on their way, which the
    /// reading's rises pay off one for one.
    ahead: i64,
    /// The reading `ahead` is counted from.
    seen: Option<i64>,
    /// When a raise was last asked for.
    raised: Option<Instant>,
}

/// How long after the last raise of the Volume its reading shows every one that was sent, on a device
/// that takes its time: what it has not shown by then was lost.
const SHOWN: Duration = Duration::from_secs(1);

impl App {
    /// Whether `intent` may go to the device at `now`. A raise of the Volume that lands above
    /// [`safety::SAFE_FRACTION`] of its range — counted from the reading and the raises let
    /// through ahead of it — spends a step of the glide's credit, a tenth of the range a second,
    /// for each notch it raises by, and is dropped, whole, while they are not paid for. So is a raise
    /// of a key held down that a Volume which takes its time is too far behind for
    /// ([`roles::held_ahead`]). Every other intent goes.
    pub(crate) fn paces(&mut self, intent: &Intent, now: Instant) -> bool {
        let Intent::Set { key, value, step } = intent else {
            return true;
        };
        if !value.eq_ignore_ascii_case("up") {
            return true;
        }
        let Some((range, stands, reading, walks)) = self
            .volume()
            .filter(|volume| volume.key.eq_ignore_ascii_case(key))
            .and_then(|volume| {
                let stands = self.raw_of(volume.id)?;
                let ends = self.on_way(volume.id).unwrap_or(stands);
                let walks = self.profile.takes_time(volume.id);
                Some((volume.range?, stands, ends, walks))
            })
        else {
            return true;
        };
        let pace = self.pointer.step_pace.get_or_insert(StepPace {
            credit: safety::Credit::FULL,
            at: now,
            ahead: 0,
            seen: None,
            raised: None,
        });
        pace.credit
            .advance(now.saturating_duration_since(pace.at), range.1 - range.0);
        pace.at = now;
        if let Some(seen) = pace.seen.filter(|&seen| reading > seen) {
            pace.ahead = (pace.ahead - (reading - seen)).max(0);
        } else if pace.seen != Some(reading) {
            pace.ahead = 0;
        }
        pace.seen = Some(reading);
        let step = (*step).max(1);
        let raised = pace.raised.replace(now);
        let since = raised.map(|at| now.saturating_duration_since(at));
        if walks {
            if since.is_none_or(|since| since > SHOWN) {
                pace.ahead = 0;
            }
            if roles::held_ahead(since, (stands, reading + pace.ahead), step) {
                return false;
            }
        }
        let mut credit = pace.credit;
        let goes = reading + pace.ahead + step <= safety::safe_step(range)
            || (0..step).all(|_| credit.spend());
        if goes {
            pace.credit = credit;
            pace.ahead += step;
        }
        goes
    }
}

/// The held steps whose function the device has answered every write of — or whose wait has run
/// out ([`App::tick`]) — and the climb's next step, written now: what the loop sends after every
/// reading and every tick.
pub(in crate::tui) fn confirmed(app: &mut App) -> Vec<Intent> {
    let mut writes = Vec::new();
    let held = app
        .pointer
        .bar_drag
        .clone()
        .filter(|drag| drag.held.is_some());
    if let Some(mut drag) = held
        && let Some(spec) = drag_spec(app, &drag)
        && let Some(held) = drag.held.take().and(drag.last)
        && !app.readings.pending.contains_key(&spec.id)
    {
        // What the pointer asks for is judged afresh, not what it came to as the step was held.
        let held = meant(app, &spec, &mut drag, held);
        app.pointer.bar_drag = Some(drag);
        if spec.volume {
            // Judged again: the reading may be nowhere near where the step was held from.
            writes.extend(aim(app, &spec, &mut None, held, false));
        } else if app.planned_raw(spec.id) != Some(held) {
            writes.push(write(app, &spec, held));
        }
    }
    writes.extend(flush_climb(app));
    writes
}

/// Let go of the held bar, the button released at column `col` of the bar drawn across `area` —
/// `end`, or `None` where there is no cell to read — and answer the write that leaves: the value
/// the pointer let go on, written now whether or not the device has answered the writes before
/// it. With no cell, the value the pointer last asked for.
pub(in crate::tui) fn release(app: &mut App, end: Option<(Rect, u16)>) -> Vec<Intent> {
    let Some(mut drag) = app.pointer.bar_drag.take() else {
        return Vec::new();
    };
    if drag.bar == Bar::Ld {
        return ld_end(app, &drag, end);
    }
    let Some(spec) = drag_spec(app, &drag) else {
        return Vec::new();
    };
    let want = match end {
        Some((area, col)) => Some(value_for(&spec, area, col)),
        None => drag.last,
    };
    match want {
        Some(want) if !rests(app, &spec, &drag, want) => {
            let want = meant(app, &spec, &mut drag, want);
            aim(app, &spec, &mut drag.held, want, true)
        }
        _ => Vec::new(),
    }
}

/// Let go of a drag whose release never reached the TUI: a left press while a bar is held is the
/// button let go of first, somewhere the mouse was not reported, so the bar is released where the
/// pointer last dragged it before the press is read afresh. Nothing for any other event.
pub(in crate::tui) fn lost(app: &mut App, event: &MouseEvent) -> Vec<Intent> {
    match event.kind {
        MouseEventKind::Down(MouseButton::Left) => release(app, None),
        _ => Vec::new(),
    }
}

/// What mouse capture turning off leaves a bar held: its button's release goes to the terminal
/// from then on, so the bar is let go where the pointer last dragged it. Nothing while capture is
/// on.
pub(in crate::tui) fn capture_off(app: &mut App) -> Vec<Intent> {
    match app.mouse {
        true => Vec::new(),
        false => release(app, None),
    }
}

/// A mouse event in the run loop: a press or a wheel step stops the climb where it stands
/// unless the press is on the Volume bar itself ([`press_elsewhere`]); the wheel steps one notch
/// after that. Moves, drags and releases leave it alone.
pub(in crate::tui) fn mouse_event(
    app: &mut App,
    kind: MouseEventKind,
    action: Option<&crate::tui::mouse::MouseAction>,
) {
    if matches!(
        kind,
        MouseEventKind::Down(_) | MouseEventKind::ScrollUp | MouseEventKind::ScrollDown
    ) {
        press_elsewhere(app, action);
    }
}

/// A mouse press stops the climb where it stands unless it is on the Volume bar itself (`action`
/// is what the press resolved to, `None` for a press on nothing): a tab, a border word, another
/// row, a box, the dead cells between. Releases and drags of a bar held are not presses.
fn press_elsewhere(app: &mut App, action: Option<&crate::tui::mouse::MouseAction>) {
    use crate::tui::mouse::MouseAction;
    let on_volume = match action {
        Some(MouseAction::BarPress { bar, .. }) => spec(app, *bar).is_some_and(|spec| spec.volume),
        _ => false,
    };
    if !on_volume {
        app.pointer.climb = None;
    }
}

/// Let go of a held computer strength bar where it was last dragged, saved: the bar is taken from
/// the pointer's state and one `done:true` is answered. Nothing, and the bar kept, for any other
/// bar or none.
pub(super) fn stop_ld(app: &mut App) -> Vec<Intent> {
    let Some(drag) = app.pointer.bar_drag.take_if(|drag| drag.bar == Bar::Ld) else {
        return Vec::new();
    };
    ld_end(app, &drag, None)
}

/// A key press stops the climb where it is and lets go of a held bar, writing the step held for
/// it. A held Volume step is written only if it is [`permitted`] still: a key never sends a
/// raise the climb has not paid for. Called before the key does what it does.
pub(super) fn stop(app: &mut App) -> Vec<Intent> {
    app.pointer.climb = None;
    let Some(mut drag) = app.pointer.bar_drag.take() else {
        return Vec::new();
    };
    if drag.bar == Bar::Ld {
        return ld_end(app, &drag, None);
    }
    let (Some(spec), Some(held)) = (drag_spec(app, &drag), drag.held.take().and(drag.last)) else {
        return Vec::new();
    };
    let held = meant(app, &spec, &mut drag, held);
    match !spec.volume || permitted(app, &spec, held) {
        true => instant(app, &spec, &mut None, held, true),
        false => Vec::new(),
    }
}

#[cfg(test)]
mod tests;
