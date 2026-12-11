// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Where the last frame drew what, so a click can ask for the same thing a key does.
//!
//! A screen records the rectangle of every row and widget it draws as it draws it; [`resolve`]
//! turns a mouse position back into one of these, reusing the same [`App`] helpers a key press
//! goes through so a click or the wheel never derives a value the keys did not already know
//! how to derive. A press on the tone-control screen's curve grabs a band's point instead, which
//! [`curve_drag`] holds until the button is let go.

use std::time::{Duration, Instant};

use crossterm::event::{KeyCode, MouseButton, MouseEvent, MouseEventKind};
use ratatui::layout::{Position, Rect};

use super::app::curve_drag::{self, Gesture};
use super::app::glide::Bar;
use super::app::{App, Intent, Ld, Pane, Screen, SettingsBox, Side, Stage, ToneRow, TubeRow, Xf};
use super::boxes::connections::Modal;
use super::boxes::device_presets;

/// The longest two left presses on the same cell can be apart and still make a double-click:
/// crossterm reports every press alone, so [`note_press`] tells a double-click by the time
/// between them.
pub const DOUBLE_CLICK: Duration = Duration::from_millis(400);

/// What a click inside one recorded rectangle asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hit {
    /// Focus row `1` (the tuple's second field) of pane `0` (its first).
    Row(Pane, usize),
    /// Flip the toggle on this row.
    ToggleOf(usize),
    /// Step this row's select back one value.
    SelectPrev(usize),
    /// Step this row's select on one value.
    SelectNext(usize),
    /// Nudge this row's level.
    Level(usize),
    /// The cells of this row's level bar, drawn over the row's own [`Hit::Level`]: a press sets
    /// the value the cell stands for and holds the bar ([`glide`](super::app::glide)); the wheel
    /// nudges the row as over the rest of it.
    LevelBar(usize),
    /// The tone control's Loudness bar, wherever it is drawn, drawn over the half's
    /// [`Hit::Loudness`]: a press sets the strength the cell stands for and holds the bar; the
    /// wheel steps the strength as over the rest of the half.
    LoudnessBar,
    /// Focus the Mode half and toggle it, off its `‹ ›` arrows.
    Mode,
    /// Step the Mode select back one value, the way `‹` on it does.
    ModePrev,
    /// Step the Mode select on one value, the way `›` on it does.
    ModeNext,
    /// Focus the Loudness half and toggle it, off its bar; the wheel over it steps the strength
    /// instead.
    Loudness,
    /// The Controls pane's Path row, every line it wraps to, label included: a click opens the
    /// PipeWire config box as `k` does, and a tooltip says the whole path and how many config
    /// lines pass.
    Path,
    /// Focus this pane.
    PaneHeader(Pane),
    /// Focus this band, 0-based.
    Band(usize),
    /// Show this side of the switch between the device's volume and tone control and the
    /// computer's.
    Side(Side),
    /// The switch line outside its two names: focuses the switch row.
    Target,
    /// Focus this point of the computer's table, 0-based.
    Point(usize),
    /// One cell of a point's row: its type (`0`), frequency, gain or Q.
    PointField(usize, usize),
    /// One value of band `0`'s row — field `1` of the edit line, an index into
    /// [`PARAMS`](super::boxes::edit_line::PARAMS) — which a click focuses the band from, as
    /// anywhere on the row, and a double-click opens the edit line on.
    BandField(usize, usize),
    /// Focus this row of the computer's Crossfeed section, which unfolds it on the tone screen;
    /// the wheel over it steps the row.
    Crossfeed(Xf),
    /// A stop of the computer side's strip: a click opens its panel.
    Stage(Stage),
    /// Step this row of the Crossfeed section one way (`-1` back, `1` on): the `‹` and `›` of
    /// its select.
    CrossfeedStep(Xf, i64),
    // The Tube panel's rows
    /// Focus this row of the computer's Tube panel; a heading folds, the wheel over a row steps it.
    Tube(TubeRow),
    /// Step this row of the Tube panel one way (`-1` back, `1` on): the `‹` and `›` of its select.
    TubeStep(TubeRow, i64),
    /// Focus this row of the computer's Loudness section, which unfolds it on the tone screen;
    /// the wheel over it steps the row.
    Ld(Ld),
    /// The `‹ on ›` of the Loudness row: a click turns loudness on or off.
    LdOn,
    /// Step this row of the Loudness section one way (`-1` back, `1` on).
    LdStep(Ld, i64),
    /// The cells of the Loudness row's strength bar, drawn over the row's own [`Hit::Ld`]: a
    /// click sets the strength the cell stands for; the wheel steps it.
    LdBar,
    /// Show this screen.
    Tab(Screen),
    /// A word on a pane's top border, which a click presses the key of.
    Key(KeyCode),
    /// The tab strip's `? help`, which opens the help overlay as `?` does.
    HelpMark,
    /// The tab strip's `esc …`, which acts as `Esc` does.
    EscMark,
    /// Focus this row of a screen with no pane of its own — the telemetry and device lists.
    ListRow(usize),
    /// Press this key of the setup wizard's key row, by where it sits in the screen's own
    /// [`hints_for`](super::keys::hints_for).
    Footer(usize),
    /// The tone-control screen's Response curve, its cells alone: a press near a band's point
    /// there grabs the band ([`curve_drag::grab`]).
    Curve,
    /// One of the Transport row's buttons, an index into
    /// [`Button::ALL`](svolder_host::Button::ALL).
    Transport(usize),
    /// Select this row of the Settings box's category.
    SettingRow(usize),
    /// Pick this adapter of the Bluetooth adapter list, an index into its rows.
    AdapterRow(usize),
    /// The link the Web UI box shows, on every line it wraps to, which a click copies and opens.
    WebLink,
    /// The token the MCP token box shows, on every line it wraps to, which a click copies.
    McpToken,
    /// Step the Settings box's selected row back, the way `←` does: the `‹` before its value.
    SettingPrev,
    /// Step the Settings box's selected row on, the way `→` does: the `›` after its value.
    SettingNext,
    /// Show this category of the Settings box, on its first row.
    SettingCategory(usize),
    /// Take this entry of the menu, an index into
    /// [`menu::entries`](super::screens::menu::entries).
    MenuEntry(usize),
    /// The dimmed cells around the menu, which a click closes it from.
    MenuOutside,
    /// Pick this row of the Scenes box, an index into its scenes.
    SceneRow(usize),
    /// Pick this row of the preset list, an index into its entries.
    PresetRow(usize),
    /// The `more ↑` (`true`) or `more ↓` (`false`) words on the preset list's border, which a
    /// click goes to that end of the list from.
    PresetEnd(bool),
    /// Focus this row of the virtual speakers' set list, an index into its rows; a double-click
    /// does what `Enter` does.
    SetRow(usize),
    /// The toast, which a click dismisses and which hides what is under it from the mouse.
    Toast,
    /// The header's `● connected` / `○ disconnected` words, which a click does nothing on; a
    /// pointer resting on them says what they are ([`tooltip`](super::boxes::tooltip)).
    Connection,
    /// The header's `mouse:on` / `mouse:off`, which a click does nothing on.
    MouseMark,
    /// The header's fault glyphs, which a click does nothing on.
    FaultMark,
    /// The Status pane's two VU rows, which a click does nothing on; a pointer resting on them says
    /// what the meter is.
    Vu,
    /// The Visualizer pane's `←→ mode`, which a click steps on as `→` does.
    VisMode,
    /// The Meters mode's `[ − ]` (`-1`) or `[ + ]` (`1`): a click steps the VU reference a dB that way.
    VuRef(i8),
    /// The Meters mode's glow word, which a click steps on as `g` does.
    Glow,
    /// The squirrel, which a click makes hop and the wheel does nothing on.
    Mascot,
    /// The bar between the device screen's Controls and Tone panes, on every row of it: a left
    /// press holds it ([`divider`](super::app::divider)) and a double-click puts it back to an
    /// even split.
    Divider,
}

/// What a selection the keys move through belongs to, for telling a cursor that moved within a
/// list from one that arrived with the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Selected {
    /// The Telemetry screen's rows.
    Telemetry,
    /// The Devices screen's list.
    Devices,
    /// The menu's entries.
    Menu,
    /// The Settings box's rows.
    Settings,
    /// The preset list's rows.
    Presets,
    /// The Scenes box's rows.
    Scenes,
    /// The AutoEq search box's results.
    Search,
    /// The virtual speakers' set list's rows.
    Sets,
}

/// The row the keys select in a list, as the last frame drew it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Selection {
    /// Which list the row is in.
    pub kind: Selected,
    /// Where the row stands in that list: its index, whatever the list is scrolled to. The
    /// Settings box counts its categories in as well, so the first row of another category is
    /// another place.
    pub index: usize,
    /// The cells the row fills.
    pub area: Rect,
}

/// Every rectangle the last frame drew something clickable in.
#[derive(Default)]
pub struct HitMap {
    /// The rectangles, in the order they were drawn.
    hits: Vec<(Rect, Hit)>,
    /// The whole cells of each level bar drawn, whatever shows of it.
    bars: Vec<(Rect, Hit)>,
    /// The rectangle of every modal box drawn, borders included, the last drawn on top.
    boxes: Vec<Rect>,
    /// The row the keys select in the list the frame ended on, the last drawn on top.
    selection: Option<Selection>,
}

impl HitMap {
    /// Record that `hit` was drawn at `area`.
    pub fn push(&mut self, area: Rect, hit: Hit) {
        self.hits.push((area, hit));
    }

    /// Record that `hit`, a level bar, was drawn at `full`, of which only `visible` shows: a pane
    /// can cut the end of a bar off. The hit answers on the visible cells, but a cell is read
    /// against the whole bar ([`HitMap::bar_area`]), so it stands for the value it is drawn at.
    pub fn push_bar(&mut self, visible: Rect, full: Rect, hit: Hit) {
        self.hits.push((visible, hit));
        self.bars.push((full, hit));
    }

    /// The cells the last frame drew the level bar `hit` across, the part a pane cut off
    /// included.
    pub fn bar_area(&self, hit: Hit) -> Option<Rect> {
        self.bars
            .iter()
            .rev()
            .find(|(_, drawn)| *drawn == hit)
            .map(|(area, _)| *area)
    }

    /// Record that a modal box was drawn over `area`, borders included.
    pub fn push_box(&mut self, area: Rect) {
        self.boxes.push(area);
    }

    /// The rectangle of the box on top: the last one the frame drew.
    pub fn top_box(&self) -> Option<Rect> {
        self.boxes.last().copied()
    }

    /// Record that the keys select row `index` of the list `kind`, drawn over `area`, in place of
    /// whatever the frame had selected before.
    pub fn select(&mut self, kind: Selected, index: usize, area: Rect) {
        self.selection = Some(Selection { kind, index, area });
    }

    /// Forget the selection drawn so far: what is drawn next covers it, and its own selection,
    /// if it has one, is what the keys are in.
    pub fn deselect(&mut self) {
        self.selection = None;
    }

    /// The row the keys select in the list on top, if the frame drew one.
    pub fn selection(&self) -> Option<Selection> {
        self.selection
    }

    /// Forget the last frame, which a new frame is about to replace.
    pub fn clear(&mut self) {
        self.hits.clear();
        self.bars.clear();
        self.boxes.clear();
        self.selection = None;
    }

    /// The last hit pushed whose rectangle contains `(x, y)`, so a widget drawn inside its own
    /// row's rectangle — a toggle's box inside the row it flips, say — wins over the row
    /// itself.
    pub fn hit_at(&self, x: u16, y: u16) -> Option<&Hit> {
        self.hits
            .iter()
            .rev()
            .find(|(area, _)| area.contains(Position { x, y }))
            .map(|(_, hit)| hit)
    }

    /// Every target of the last frame with the rectangle it was drawn in, in the order drawn.
    pub fn entries(&self) -> impl Iterator<Item = (Rect, Hit)> + '_ {
        self.hits.iter().copied()
    }

    /// Every rectangle the last frame drew `hit` in, in the order they were drawn.
    pub fn areas_of(&self, hit: Hit) -> impl Iterator<Item = Rect> + '_ {
        self.hits
            .iter()
            .filter(move |(_, drawn)| *drawn == hit)
            .map(|(area, _)| *area)
    }

    /// The rectangle the last frame drew `hit` in — the last of them, for a hit drawn twice — or
    /// `None` for one it did not draw.
    pub fn area_of(&self, hit: Hit) -> Option<Rect> {
        self.hits
            .iter()
            .rev()
            .find(|(_, drawn)| *drawn == hit)
            .map(|(area, _)| *area)
    }
}

/// What resolving a mouse event against the last frame's hits asks for.
#[derive(Debug, Clone, PartialEq)]
pub enum MouseAction {
    /// Make the squirrel hop.
    Mascot,
    /// Put the Bluetooth adapter list's cursor on this adapter: a first click only selects.
    AdapterAt(usize),
    /// Focus row `1` of pane `0`, the way `Tab` then the arrow keys would.
    Focus(Pane, usize),
    /// Carry out this intent, the way a key that asks for it would.
    Intent(Intent),
    /// Carry out these writes to the bands, finished as a band key's are by
    /// [`App::band_edit`]: on a tone control in Flat mode, the switch to EQ after them.
    BandEdit(Vec<Intent>),
    /// Show this screen, the way `e`, `t`, `d` or `Esc` would.
    Screen(Screen),
    /// Focus this band, 0-based.
    Band(usize),
    /// Focus this half of the tone control's header or Tone pane rows — Mode or Loudness — and
    /// toggle it, finished the way [`App::click_tone_row`] finishes it.
    ToggleTone(ToneRow),
    /// Open this stage's panel.
    Stage(Stage),
    /// Focus this row of the Crossfeed section and, from a `‹` or `›`, step it that way
    /// (`0`: only focus).
    Crossfeed {
        /// The row.
        row: Xf,
        /// The step: `-1`, `0` or `1`.
        step: i64,
    },
    /// Focus this row of the Tube panel and, from a `‹` or `›`, step it that way (`0`: only
    /// focus).
    Tube {
        /// The row.
        row: TubeRow,
        /// The step: `-1`, `0` or `1`.
        step: i64,
    },
    /// Focus this row of the Loudness section and, from a `‹` or `›`, step it that way (`0`:
    /// only focus).
    Ld {
        /// The row.
        row: Ld,
        /// The step: `-1`, `0` or `1`.
        step: i64,
    },
    /// Turn loudness on or off.
    LdOn,
    /// Click one cell of a computer point's row.
    PointField {
        /// The point, 0-based.
        point: usize,
        /// Its cell: type, frequency, gain, Q.
        field: usize,
    },
    /// Step the tone control's mode this way, the way a click on the Mode select's `‹` or `›`
    /// does: finished the way [`App::step_tone_mode`] finishes it, with no change of focus.
    StepMode(i64),
    /// A click on the switch: focus its row, and on a name show that side.
    Target(Option<Side>),
    /// Press this key, which is what a click on a word of a border asks for.
    Key(KeyCode),
    /// Focus this row of the preset list and load it, the way `Enter` on it does.
    PresetPick(usize),
    /// Focus this row of the preset list, or the last one for a row past the end.
    PresetGo(usize),
    /// Focus this row of the Scenes box, and on the focused row recall it, as `Enter` does.
    ScenePick(usize),
    /// Focus this row of the virtual speakers' set list and, on a double-click of the focused
    /// row, fetch or use it.
    SetRow(usize),
    /// Hold this band's point for this gesture, focusing the band: a press on the curve that
    /// grabbed it ([`curve_drag::start`]).
    Grab {
        /// The band grabbed, 0-based.
        band: usize,
        /// What dragging it does.
        gesture: Gesture,
        /// The cell the press landed on.
        at: (u16, u16),
    },
    /// Drag the point being held to this cell of the curve drawn in these cells, finished as a
    /// band key's writes are ([`curve_drag::to`]).
    DragTo {
        /// The cell under the pointer, which may be past the curve's edges.
        at: (u16, u16),
        /// The cells the last frame drew the curve in.
        curve: Rect,
    },
    /// Open the edit line on this band with this field focused — an index into
    /// [`PARAMS`](super::boxes::edit_line::PARAMS) — the way a double-click on that value of the
    /// band's row does ([`edit_line::open_at`](super::boxes::edit_line::open_at)).
    EditBand {
        /// The band, 0-based.
        band: usize,
        /// The field to focus.
        field: usize,
    },
    /// Focus the Transport row on this button, an index into
    /// [`Button::ALL`](svolder_host::Button::ALL), and press it, the way `Enter` there would
    /// ([`App::click_transport`]).
    Transport(usize),
    /// Move the Settings box to this category and row.
    Setting(SettingsBox),
    /// Dismiss the toast.
    DismissToast,
    /// Press a level bar drawn across `area` at column `at`: focus its row, set the value the
    /// cell stands for and hold the bar ([`glide::press`](super::app::glide::press)).
    BarPress {
        /// The bar pressed.
        bar: Bar,
        /// The column pressed.
        at: u16,
        /// The cells the last frame drew the bar in.
        area: Rect,
    },
    /// Drag the held bar to column `at` of the bar drawn across `area`.
    BarTo {
        /// The column under the pointer, which may be past the bar's ends.
        at: u16,
        /// The cells the last frame drew the bar in.
        area: Rect,
    },
    /// Let go of the held bar, its button released at column `at` with the bar last drawn in
    /// `area` — `None` where the last frame drew none.
    BarRelease {
        /// The column under the pointer as the button was released.
        at: u16,
        /// The cells the last frame drew the bar in.
        area: Option<Rect>,
    },
    /// Hold the bar between the two panes for a press at column `at`.
    DividerPress {
        /// The column pressed.
        at: u16,
    },
    /// Drag the held bar to column `at`.
    DividerTo {
        /// The column under the pointer, which may be past where the bar can go.
        at: u16,
    },
    /// Let go of the held bar.
    DividerRelease,
    /// Put the bar back to an even split, as a double-click on it asks.
    DividerReset,
    /// Let go of the point being dragged, its button released at this cell with the curve last
    /// drawn in these cells — `None` where the last frame drew none — writing where it let go
    /// ([`curve_drag::release`]).
    Release {
        /// The cell under the pointer as the button was released.
        at: (u16, u16),
        /// The cells the last frame drew the curve in.
        curve: Option<Rect>,
    },
}

/// Note a left press at `event`'s cell at `now`, before it is resolved: whether it is the second
/// of a double-click — on the same cell as the press before it and within [`DOUBLE_CLICK`] of it
/// — which is what [`resolve`] reads the press as. A press elsewhere or later starts over, as does
/// the press after a double-click, so a third press is a click again, and a press a box over the
/// screen swallows or a drag held by the other button ignores. Nothing but a left press is
/// noted.
pub fn note_press(app: &mut App, event: &MouseEvent, now: Instant) {
    if event.kind != MouseEventKind::Down(MouseButton::Left) {
        return;
    }
    // A press a box swallows, or one a drag of the other button ignores, is no click: it makes
    // no double-click with the press after it.
    if app.modal_open()
        || app.pointer.curve_drag.is_some()
        || app.pointer.bar_drag.is_some()
        || app.pointer.divider_drag.is_some()
    {
        app.pointer.last_press = None;
        app.pointer.double_click = false;
        return;
    }
    let at = (event.column, event.row);
    app.pointer.double_click = app.pointer.last_press.is_some_and(|(cell, when)| {
        cell == at && now.saturating_duration_since(when) <= DOUBLE_CLICK
    });
    app.pointer.last_press = (!app.pointer.double_click).then_some((at, now));
}

/// Turn one mouse event into what it asks for, against `hits` (the rectangles the last frame
/// drew) and `app` (the current values a toggle or a select needs to know which way to step).
///
/// A left click (`Down`) and the wheel (`ScrollUp`/`ScrollDown`) resolve against whatever they
/// land on; the second press of a double-click ([`note_press`]) on one of a band row's values
/// opens the edit line on that value's field, where a single click focuses the band as anywhere
/// on its row. On the tone-control screen's curve a left or a right press grabs a band's point
/// instead ([`curve_drag::grab`]) — a right press anywhere else asks for nothing. Dragging with the
/// button a drag is held by drags the point wherever the pointer goes while the curve is drawn,
/// and releasing that button lets go of it. While a drag is held, a press of the other button
/// asks for nothing; a press of its own is read as a fresh press, the loop having let the drag
/// go first ([`curve_drag::lost`]). A move (which [`tooltip::hover`](super::boxes::tooltip::hover)
/// reads instead), a middle click, and a drag or release with no drag held by its button ask
/// for nothing.
///
/// A left press on a level's bar ([`Hit::LevelBar`], [`Hit::LoudnessBar`]) holds the bar: the
/// drag then follows the pointer wherever it goes, and the release lets go of it
/// ([`glide`](super::app::glide)). While one is held, a press of any other button asks for nothing.
///
/// While the help overlay is open it is the only thing the mouse reaches: a click anywhere
/// closes it (as `Esc` does), and the wheel scrolls it a line at a time (as `↑`/`↓` do). The
/// screen under it is read through the overlay, never clicked through it.
///
/// The menu is the mouse's own while it is open: a left click on an entry takes it as its key
/// does, a left click outside the box closes it, and everything else asks for nothing.
///
/// The Settings box is the mouse's own while it is open: a left click on a row selects it, on
/// the `‹` or `›` of the selected row steps it as `←` or `→` do, and on a category's name shows
/// that category, and on the `esc close` of its bottom border closes it; a click inside the box
/// anywhere else, the right button and the wheel ask for nothing. A left click outside the box
/// closes it as `Esc` does, or, with an edit line or a question open over its rows, outside that
/// box, cancels it.
///
/// The preset list is the mouse's own while it shows its presets: a left click on a row loads it
/// as `Enter` does, the wheel moves the selection as `↑`/`↓` do, a click on the `more ↑` or
/// `more ↓` of its border goes to the first or last row, and a left click outside the box closes
/// it as `Esc` does. Its prompts and questions are answered from the keyboard.
///
/// The device's own preset list is the same: its rows, wheel, `more` words and outside click act
/// as the preset list's do; its header takes no click, and its save question is answered from the
/// keyboard.
///
/// The device editor, the removal question, a band's edit line and the `q` question are answered
/// from the keyboard: a click inside one asks for nothing, and a left click outside it presses
/// `Esc`, which closes it or cancels what it asks, and reaches nothing under it.
///
/// The toast is the one exception to all of that: it is drawn over every box, so a left click
/// on it dismisses it whatever box is open and reaches nothing under it; a right press, a
/// middle press and the wheel over it ask for nothing, and a drag or release passes through to
/// what it would reach without the toast.
pub fn resolve(hits: &HitMap, event: MouseEvent, app: &App) -> Option<MouseAction> {
    // The toast is drawn over everything, boxes included: a click on it dismisses it, and
    // nothing under it is reached.
    // A drag held across it keeps going, and its release is still seen.
    if hits.hit_at(event.column, event.row) == Some(&Hit::Toast) {
        match event.kind {
            MouseEventKind::Down(MouseButton::Left) => return Some(MouseAction::DismissToast),
            MouseEventKind::Down(_) | MouseEventKind::ScrollUp | MouseEventKind::ScrollDown => {
                return None;
            }
            _ => {}
        }
    }
    if app.overlays.help_open {
        return match event.kind {
            MouseEventKind::Down(MouseButton::Left) => Some(MouseAction::Key(KeyCode::Esc)),
            MouseEventKind::ScrollUp => Some(MouseAction::Key(KeyCode::Up)),
            MouseEventKind::ScrollDown => Some(MouseAction::Key(KeyCode::Down)),
            _ => None,
        };
    }
    // The menu is clicked: an entry takes it as its key does, and anywhere outside the box
    // closes it as `Esc` does.
    if app.overlays.menu.is_some() {
        return match (event.kind, hits.hit_at(event.column, event.row)) {
            (MouseEventKind::Down(MouseButton::Left), Some(Hit::MenuEntry(entry))) => {
                let entries = crate::tui::screens::menu::entries(app);
                let entry = entries.get(*entry).copied()?;
                Some(MouseAction::Key(KeyCode::Char(entry.key())))
            }
            (MouseEventKind::Down(MouseButton::Left), Some(Hit::MenuOutside)) => {
                Some(MouseAction::Key(KeyCode::Esc))
            }
            _ => None,
        };
    }
    // A left click outside the box on top closes it as `Esc` does, whatever is drawn there: the
    // greyed header's `esc` mark and logo included. It never reaches what is under the box.
    if matches!(event.kind, MouseEventKind::Down(MouseButton::Left))
        && (app.overlays.settings.is_some() || app.modal_open())
        && hits.top_box().is_some_and(|top| {
            !top.contains(Position {
                x: event.column,
                y: event.row,
            })
        })
    {
        return Some(MouseAction::Key(KeyCode::Esc));
    }
    // The Settings box is clicked: its rows, the arrows on the selected one and its categories.
    // Under the quit question it is a box like any other, answered from the keyboard.
    if app.overlays.settings.is_some() && !app.overlays.quitting {
        return match event.kind {
            MouseEventKind::Down(MouseButton::Left) => resolve_box_click(hits, event, app),
            _ => None,
        };
    }
    // The preset list is clicked and scrolled while it shows its presets; a click outside it was
    // answered above.
    if (app.presets.choosing() || device_presets::choosing(app)) && !app.overlays.quitting {
        return match (event.kind, hits.hit_at(event.column, event.row)) {
            (MouseEventKind::Down(MouseButton::Left), Some(&Hit::PresetRow(row))) => {
                Some(MouseAction::PresetPick(row))
            }
            (MouseEventKind::Down(MouseButton::Left), Some(&Hit::PresetEnd(top))) => {
                Some(MouseAction::PresetGo(if top { 0 } else { usize::MAX }))
            }
            (MouseEventKind::ScrollUp, _) => Some(MouseAction::Key(KeyCode::Up)),
            (MouseEventKind::ScrollDown, _) => Some(MouseAction::Key(KeyCode::Down)),
            _ => None,
        };
    }
    // The Scenes box is clicked and scrolled while it shows its scenes: a click focuses a row, and
    // a click on the focused row recalls it.
    if crate::tui::boxes::scenes::choosing(app) && !app.overlays.quitting {
        return match (event.kind, hits.hit_at(event.column, event.row)) {
            (MouseEventKind::Down(MouseButton::Left), Some(&Hit::SceneRow(row))) => {
                Some(MouseAction::ScenePick(row))
            }
            (MouseEventKind::ScrollUp, _) => Some(MouseAction::Key(KeyCode::Up)),
            (MouseEventKind::ScrollDown, _) => Some(MouseAction::Key(KeyCode::Down)),
            _ => None,
        };
    }
    // The set list is clicked and scrolled while it shows its sets.
    if app
        .speakers_box
        .list
        .as_ref()
        .is_some_and(|list| matches!(list.step, crate::tui::boxes::speakers::Step::Choosing))
        && !app.overlays.quitting
    {
        return match (event.kind, hits.hit_at(event.column, event.row)) {
            (MouseEventKind::Down(MouseButton::Left), Some(&Hit::SetRow(row))) => {
                Some(MouseAction::SetRow(row))
            }
            (MouseEventKind::ScrollUp, _) => Some(MouseAction::Key(KeyCode::Up)),
            (MouseEventKind::ScrollDown, _) => Some(MouseAction::Key(KeyCode::Down)),
            _ => None,
        };
    }
    // Every other modal box is answered from the keyboard: the rows under it are not to be
    // clicked out from underneath what is being answered.
    if app.modal_open() {
        return None;
    }
    let at = (event.column, event.row);
    // The other button pressed while a drag is held does nothing: the drag's own is still down.
    if let (Some(drag), MouseEventKind::Down(button)) =
        (app.pointer.curve_drag.as_ref(), event.kind)
        && drag.gesture.button() != button
    {
        return None;
    }
    // A bar held is held by the left button: a press of any other does nothing meanwhile.
    if (app.pointer.bar_drag.is_some() || app.pointer.divider_drag.is_some())
        && matches!(event.kind, MouseEventKind::Down(button) if button != MouseButton::Left)
    {
        return None;
    }
    if app.pointer.divider_drag.is_some() {
        match event.kind {
            MouseEventKind::Drag(MouseButton::Left) => {
                return Some(MouseAction::DividerTo { at: at.0 });
            }
            MouseEventKind::Up(MouseButton::Left) => return Some(MouseAction::DividerRelease),
            _ => {}
        }
    }
    if let Some(bar) = app.pointer.bar_drag.as_ref().map(|drag| drag.bar) {
        match event.kind {
            MouseEventKind::Drag(MouseButton::Left) => {
                return hits
                    .bar_area(bar.hit())
                    .map(|area| MouseAction::BarTo { at: at.0, area });
            }
            MouseEventKind::Up(MouseButton::Left) => {
                return Some(MouseAction::BarRelease {
                    at: at.0,
                    area: hits.bar_area(bar.hit()),
                });
            }
            _ => {}
        }
    }
    match event.kind {
        MouseEventKind::Down(MouseButton::Left) => {
            resolve_click(hits, event.column, event.row, app)
        }
        MouseEventKind::Down(MouseButton::Right) => resolve_press(hits, at, app, Gesture::Width),
        MouseEventKind::Drag(button) => {
            app.pointer
                .curve_drag
                .as_ref()
                .filter(|drag| drag.gesture.button() == button)?;
            let curve = hits.area_of(Hit::Curve)?;
            Some(MouseAction::DragTo { at, curve })
        }
        MouseEventKind::Up(button) => app
            .pointer
            .curve_drag
            .as_ref()
            .filter(|drag| drag.gesture.button() == button)
            .map(|_| MouseAction::Release {
                at,
                curve: hits.area_of(Hit::Curve),
            }),
        MouseEventKind::ScrollUp => resolve_wheel(hits, event.column, event.row, app, 1),
        MouseEventKind::ScrollDown => resolve_wheel(hits, event.column, event.row, app, -1),
        _ => None,
    }
}

/// A left click on the Settings box: a row selects it, the arrows on the selected row step it
/// as `←` and `→` do, a category's name shows that category, and anywhere else does nothing.
fn resolve_box_click(hits: &HitMap, event: MouseEvent, app: &App) -> Option<MouseAction> {
    let at = app.overlays.settings?;
    match *hits.hit_at(event.column, event.row)? {
        // The adapter row has no arrows to click, so a second click on it opens its list.
        Hit::SettingRow(row)
            if row == at.row
                && super::screens::settings::current(at)
                    == super::screens::settings::Setting::Adapter =>
        {
            Some(MouseAction::Key(KeyCode::Enter))
        }
        Hit::SettingRow(row) => Some(MouseAction::Setting(SettingsBox { row, ..at })),
        Hit::SettingPrev => Some(MouseAction::Key(KeyCode::Left)),
        Hit::SettingNext => Some(MouseAction::Key(KeyCode::Right)),
        Hit::EscMark => Some(MouseAction::Key(KeyCode::Esc)),
        Hit::WebLink => Some(MouseAction::Intent(Intent::OpenWebLink)),
        Hit::McpToken => Some(MouseAction::Intent(Intent::CopyToken)),
        Hit::AdapterRow(at) => match app.overlays.conn.modal.as_ref()? {
            Modal::Adapters(list) if list.at == at => list
                .pick_at(at)
                .map(|(address, name)| MouseAction::Intent(Intent::PickAdapter { address, name })),
            Modal::Adapters(_) => Some(MouseAction::AdapterAt(at)),
            _ => None,
        },
        Hit::SettingCategory(category) => {
            Some(MouseAction::Setting(SettingsBox { category, row: 0 }))
        }
        _ => None,
    }
}

/// A press at `at` for `gesture`: the band it grabs where it lands on the curve, and nothing
/// anywhere else or where it grabs nothing.
fn resolve_press(
    hits: &HitMap,
    at: (u16, u16),
    app: &App,
    gesture: Gesture,
) -> Option<MouseAction> {
    if hits.hit_at(at.0, at.1) != Some(&Hit::Curve) {
        return None;
    }
    let curve = hits.area_of(Hit::Curve)?;
    curve_drag::grab(app, curve, at, gesture).map(|band| MouseAction::Grab { band, gesture, at })
}

/// A left click against the hit under it.
fn resolve_click(hits: &HitMap, x: u16, y: u16, app: &App) -> Option<MouseAction> {
    match *hits.hit_at(x, y)? {
        Hit::Row(pane, i) => Some(MouseAction::Focus(pane, i)),
        Hit::Level(i) => Some(MouseAction::Focus(Pane::Controls, i)),
        Hit::LevelBar(i) => bar_press(hits, Bar::Row(i), x),
        Hit::LoudnessBar => bar_press(hits, Bar::Loudness, x),
        Hit::ListRow(i) => Some(MouseAction::Focus(app.pane, i)),
        Hit::ToggleOf(i) => intent(app.flip_row(i)),
        Hit::SelectPrev(i) => intent(app.step_row(i, -1)),
        Hit::SelectNext(i) => intent(app.step_row(i, 1)),
        Hit::PaneHeader(pane) => Some(MouseAction::Focus(pane, app.selected())),
        Hit::Band(i) | Hit::Point(i) => Some(MouseAction::Band(i)),
        Hit::PointField(point, field) => Some(MouseAction::PointField { point, field }),
        Hit::Crossfeed(row) => Some(MouseAction::Crossfeed { row, step: 0 }),
        Hit::CrossfeedStep(row, step) => Some(MouseAction::Crossfeed { row, step }),
        Hit::Stage(stage) => Some(MouseAction::Stage(stage)),
        Hit::Tube(row) => Some(MouseAction::Tube { row, step: 0 }),
        Hit::TubeStep(row, step) => Some(MouseAction::Tube { row, step }),
        Hit::Ld(row) => Some(MouseAction::Ld { row, step: 0 }),
        Hit::LdStep(row, step) => Some(MouseAction::Ld { row, step }),
        Hit::LdOn => Some(MouseAction::LdOn),
        Hit::LdBar => bar_press(hits, Bar::Ld, x),
        Hit::Side(side) => Some(MouseAction::Target(Some(side))),
        Hit::Target => Some(MouseAction::Target(None)),
        // The edit line is drawn over the tone-control screen only, so on the device screen's
        // Tone pane a double-click selects the band and goes no further.
        Hit::BandField(band, field) => Some(
            match app.pointer.double_click && app.screen == Screen::Tone {
                true => MouseAction::EditBand { band, field },
                false => MouseAction::Band(band),
            },
        ),
        // The tab of the screen showing asks for nothing.
        Hit::Tab(screen) => (screen != app.screen).then_some(MouseAction::Screen(screen)),
        Hit::HelpMark => Some(MouseAction::Key(KeyCode::Char('?'))),
        Hit::EscMark => Some(MouseAction::Key(KeyCode::Esc)),
        // A word of a border is the key, whether or not it is worth pressing here: the key
        // does what it does.
        Hit::Key(code) => Some(MouseAction::Key(code)),
        // The setup wizard answers the clicks on its own key row.
        Hit::Footer(_) => None,
        Hit::VisMode => Some(MouseAction::Key(KeyCode::Right)),
        Hit::VuRef(by) => Some(MouseAction::Key(KeyCode::Char(match by < 0 {
            true => '-',
            false => '+',
        }))),
        Hit::Glow => Some(MouseAction::Key(KeyCode::Char('g'))),
        Hit::Mascot => Some(MouseAction::Mascot),
        Hit::Divider => Some(match app.pointer.double_click {
            true => MouseAction::DividerReset,
            false => MouseAction::DividerPress { at: x },
        }),
        Hit::Mode => Some(MouseAction::ToggleTone(ToneRow::Mode)),
        Hit::ModePrev => Some(MouseAction::StepMode(-1)),
        Hit::ModeNext => Some(MouseAction::StepMode(1)),
        Hit::Loudness => Some(MouseAction::ToggleTone(ToneRow::Loudness)),
        Hit::Curve => resolve_press(hits, (x, y), app, Gesture::Move),
        Hit::Transport(button) => Some(MouseAction::Transport(button)),
        Hit::Path => Some(MouseAction::Key(KeyCode::Char('k'))),
        Hit::Toast => Some(MouseAction::DismissToast),
        // These only say what they are to a resting pointer.
        Hit::Connection | Hit::MouseMark | Hit::FaultMark | Hit::Vu => None,
        // The menu answers its own clicks.
        Hit::MenuEntry(_) | Hit::MenuOutside => None,
        // The preset list answers its own clicks.
        Hit::PresetRow(_) | Hit::PresetEnd(_) | Hit::SetRow(_) | Hit::SceneRow(_) => None,
        // These are drawn by the Settings box alone, which answers its own clicks.
        Hit::SettingRow(_)
        | Hit::SettingPrev
        | Hit::SettingNext
        | Hit::SettingCategory(_)
        | Hit::WebLink
        | Hit::AdapterRow(_)
        | Hit::McpToken => None,
    }
}

/// A left press at column `x` on `bar`, against the cells the last frame drew it in.
fn bar_press(hits: &HitMap, bar: Bar, x: u16) -> Option<MouseAction> {
    let area = hits.bar_area(bar.hit())?;
    Some(MouseAction::BarPress { bar, at: x, area })
}

/// A `dir` step of the wheel (`1` for `ScrollUp`, `-1` for `ScrollDown`) against the hit under
/// it: a level, a band's gain, the loudness bar, or on the tone curve the Q of the band under
/// the pointer — the one a right press there grabs ([`curve_drag::grab`]), or the band the cursor
/// is on where the curve is drawn from none — up narrowing the bell and down widening it. Anything
/// else asks for nothing.
fn resolve_wheel(hits: &HitMap, x: u16, y: u16, app: &App, dir: i64) -> Option<MouseAction> {
    let edit = |writes: Vec<Intent>| (!writes.is_empty()).then_some(MouseAction::BandEdit(writes));
    match *hits.hit_at(x, y)? {
        Hit::Level(i) | Hit::LevelBar(i) => intent(app.nudge_row(i, dir)),
        Hit::Band(i) | Hit::BandField(i, _) | Hit::Point(i) | Hit::PointField(i, _) => {
            edit(app.nudge_band(i, dir))
        }
        Hit::Loudness | Hit::LoudnessBar => intent(app.step_loudness(dir)),
        // The wheel steps the row it is over, up for on (the next preset, a bigger value).
        Hit::Stage(_) => None,
        Hit::Crossfeed(row) | Hit::CrossfeedStep(row, _) => Some(MouseAction::Crossfeed {
            row,
            step: dir.signum(),
        }),
        Hit::Tube(row) | Hit::TubeStep(row, _) => Some(MouseAction::Tube {
            row,
            step: dir.signum(),
        }),
        Hit::Ld(row) | Hit::LdStep(row, _) => Some(MouseAction::Ld {
            row,
            step: dir.signum(),
        }),
        Hit::LdBar => Some(MouseAction::Ld {
            row: Ld::Strength,
            step: dir.signum(),
        }),
        Hit::LdOn => None,
        Hit::Curve => {
            let curve = hits.area_of(Hit::Curve)?;
            let band =
                curve_drag::grab(app, curve, (x, y), Gesture::Width).unwrap_or(app.tone.band);
            edit(app.nudge_q(band, dir))
        }
        _ => None,
    }
}

/// The last (and, for every helper this calls, only) intent a key path answered with, as a
/// [`MouseAction`], or nothing at all from a path that asked for nothing.
fn intent(mut intents: Vec<Intent>) -> Option<MouseAction> {
    intents.pop().map(MouseAction::Intent)
}

#[cfg(test)]
mod device_preset_tests;
#[cfg(test)]
mod preset_tests;
#[cfg(test)]
mod tests;
