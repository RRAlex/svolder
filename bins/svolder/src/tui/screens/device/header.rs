// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The header every screen draws: the small wordmark where the screen is wide enough, the
//! device, its link, its faults, the mouse indicator and the clock, over the rule, which on
//! the screens of the device is the tab strip.

use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::style::Modifier;
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;

use crate::format::READINGS_OLD;
use crate::tui::app::{App, Holding, Screen};
use crate::tui::decoration::wordmark::{self, Size};
use crate::tui::layout_tier::Tier;
use crate::tui::mouse::{Hit, HitMap};
use crate::tui::render::Logo;
use crate::tui::theme::{Role, Theme};
use crate::tui::widgets::{graph, spinner};

use super::{FIRMWARE, cells, cut_cells, raw_of};

/// Rows every screen's header takes on a screen `width` columns wide: one row of text and
/// the accent rule under it, or the small wordmark's two rows and the rule on a screen wide
/// enough to carry the mark.
pub(crate) fn header_height(width: u16) -> u16 {
    match marked(width) {
        true => wordmark::height(Size::Small) + 1,
        false => 2,
    }
}

/// What the header's bottom row is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rule {
    /// A plain accent rule, across the setup wizard's header.
    Plain,
    /// The tab strip of a screen of the device: the four tabs with `current` marked, the EQ tab
    /// faint where its screen has nothing to draw (`has_tone` false), and the help and Esc marks
    /// at the right end.
    Tabs {
        /// The screen being drawn, whose tab is marked.
        current: Screen,
        /// Whether the tone-control screen has something to draw: the device's tone control, or the
        /// computer's while its side is shown.
        has_tone: bool,
        /// Whether there is a device whose telemetry could be shown: the tab is left out
        /// without one.
        has_telemetry: bool,
    },
}

/// Draw a header of `line` into `area`: the small wordmark first on a screen wide enough for
/// it, the text on the row above the rule, and `rule` across the bottom row, recording in
/// `hits` what a click on the strip's tabs and marks asks for.
///
/// Every screen draws its header through this, so the tone screen's own header line lands on
/// the same row as the device screen's.
pub(in crate::tui::screens) fn draw_header(
    frame: &mut Frame,
    area: Rect,
    theme: &Theme,
    line: Line<'static>,
    rule: &Rule,
    hits: &mut HitMap,
) {
    if marked(area.width) {
        frame.render_widget(
            Paragraph::new(wordmark::lines(Size::Small, theme)),
            Rect {
                x: area.x + MARK_LEFT,
                y: area.y,
                width: wordmark::width(Size::Small),
                height: wordmark::height(Size::Small).min(area.height),
            },
        );
    }
    frame.render_widget(Paragraph::new(line), header_text(area));
    let row = Rect {
        y: area.y + area.height.saturating_sub(1),
        height: 1.min(area.height),
        ..area
    };
    let (rule_line, marks) = header_rule(theme, area.width, rule);
    frame.render_widget(Paragraph::new(rule_line), row);
    for (at, width, hit) in marks {
        hits.push(
            Rect {
                x: row.x + at,
                width,
                ..row
            }
            .intersection(row),
            hit,
        );
    }
}

/// Where the header's text line goes inside `area`: the row directly above the rule, which on
/// a marked header is the mark's second row, in the columns the mark leaves.
pub(in crate::tui::screens) fn header_text(area: Rect) -> Rect {
    let left = match marked(area.width) {
        true => MARK_LEFT + wordmark::width(Size::Small) + MARK_GAP,
        false => 0,
    };
    Rect {
        x: area.x + left,
        y: area.y + area.height.saturating_sub(2),
        width: area.width.saturating_sub(left),
        height: 1.min(area.height),
    }
}

/// Whether a screen `width` columns wide carries the wordmark in its header.
pub(in crate::tui::screens) fn marked(width: u16) -> bool {
    width >= MARK_FLOOR
}

/// The word the header's text row opens on where the screen is too narrow for the mark.
const WORD: &str = "svolder";

/// Where a header in `area` draws svolder's own logo: the small wordmark on a screen wide
/// enough for it, else the bold word that opens the text row.
pub(crate) fn logo_of(area: Rect) -> Option<Logo> {
    if area.height < 2 {
        return None;
    }
    Some(match marked(area.width) {
        true => Logo::Mark(Rect {
            x: area.x + MARK_LEFT,
            y: area.y,
            width: wordmark::width(Size::Small),
            height: wordmark::height(Size::Small).min(area.height),
        }),
        false => {
            let text = header_text(area);
            Logo::Word(Rect {
                x: text.x + 1,
                y: text.y,
                width: WORD.len() as u16,
                height: 1,
            })
        }
    })
}

/// Columns a screen must have before its header carries the small wordmark.
const MARK_FLOOR: u16 = 100;
/// Columns before the mark, which the text row's own leading space matches.
const MARK_LEFT: u16 = 1;
/// Columns between the mark and the header's text.
const MARK_GAP: u16 = 2;

/// The tabs of the strip in order, each with the screen it shows, its name and the key that
/// shows it.
const TABS: [(Screen, &str, Option<char>); 5] = [
    (Screen::Device, "Controls", Some('c')),
    (Screen::Tone, "EQ", Some('e')),
    (Screen::Telemetry, "Telemetry", Some('t')),
    (Screen::Devices, "Devices", Some('d')),
    (Screen::Visualizer, "Visualizer", Some('v')),
];

/// The rule under the header, across a screen `width` columns wide, and the cells of it a click
/// reaches: each as its offset from the left, its width and what it asks for.
///
/// A strip is a dash, the tabs joined by `──` (the current one as `┤ Name ├`, the others as
/// ` Name `), dashes filling to ` ? help ─ esc menu ` (`esc back` off the device screen) and
/// one more dash.
fn header_rule(theme: &Theme, width: u16, rule: &Rule) -> (Line<'static>, Vec<(u16, u16, Hit)>) {
    let rule_style = theme.style(Role::Rule);
    let Rule::Tabs {
        current,
        has_tone,
        has_telemetry,
    } = *rule
    else {
        let plain = Span::styled("─".repeat(usize::from(width)), rule_style);
        return (Line::from(plain), Vec::new());
    };
    let text = theme.style(Role::Text);
    let key = theme.style(Role::KeyHint).add_modifier(Modifier::BOLD);
    let mut spans = vec![Span::styled("─", rule_style)];
    let mut marks = Vec::new();
    let mut at = 1usize;
    let tabs = TABS
        .into_iter()
        .filter(|(screen, ..)| has_telemetry || *screen != Screen::Telemetry);
    for (n, (screen, name, letter)) in tabs.enumerate() {
        if n > 0 {
            spans.push(Span::styled("──", rule_style));
            at += 2;
        }
        let faint = screen == Screen::Tone && !has_tone;
        if screen == current {
            let accent = theme.style(Role::Cursor).add_modifier(Modifier::BOLD);
            spans.push(Span::styled("┤ ", rule_style));
            spans.push(Span::styled(name, accent));
            spans.push(Span::styled(" ├", rule_style));
            at += 2 + name.chars().count() + 2;
            continue;
        }
        spans.push(Span::styled(" ", rule_style));
        at += 1;
        match (faint, letter) {
            (true, _) => spans.push(Span::styled(name, theme.style(Role::Faint))),
            (false, Some(_)) => {
                let (first, rest) = name.split_at(1);
                spans.push(Span::styled(first, key));
                spans.push(Span::styled(rest, text));
            }
            (false, None) => spans.push(Span::styled(name, text)),
        }
        if !faint {
            marks.push((at, name.chars().count(), Hit::Tab(screen)));
        }
        at += name.chars().count();
        spans.push(Span::styled(" ", rule_style));
        at += 1;
    }
    let esc = match current {
        Screen::Device => "menu",
        _ => "back",
    };
    // ` ? help ─ esc <word> ` and the closing dash.
    let tail = 1 + "? help".len() + 1 + 1 + 1 + "esc ".len() + esc.len() + 1 + 1;
    let fill = usize::from(width).saturating_sub(at + tail);
    spans.push(Span::styled("─".repeat(fill), rule_style));
    at += fill;
    spans.push(Span::styled(" ", rule_style));
    at += 1;
    marks.push((at, "? help".len(), Hit::HelpMark));
    spans.push(Span::styled("?", key));
    spans.push(Span::styled(" help", text));
    spans.push(Span::styled(" ─ ", rule_style));
    at += "? help".len() + 3;
    marks.push((at, "esc ".len() + esc.len(), Hit::EscMark));
    spans.push(Span::styled("esc", key));
    spans.push(Span::styled(format!(" {esc}"), text));
    spans.push(Span::styled(" ─", rule_style));
    let marks = marks
        .into_iter()
        .map(|(at, width, hit)| {
            (
                u16::try_from(at).unwrap_or(u16::MAX),
                u16::try_from(width).unwrap_or(u16::MAX),
                hit,
            )
        })
        .collect();
    (Line::from(spans), marks)
}

/// Record the cells of the header's connection words, the faults and the mouse indicator from
/// the `marks` [`header_built`] answered, which
/// [`Hit::Connection`], [`Hit::FaultMark`] and [`Hit::MouseMark`] answer on. A click on any of
/// them does nothing; a pointer resting on one says what it is.
pub(in crate::tui::screens) fn push_marks(
    hits: &mut HitMap,
    area: Rect,
    marks: Vec<(usize, usize, Hit)>,
) {
    let text = header_text(area);
    for (at, width, hit) in marks {
        let (rect, hit) = mark_rect(text, at, width, hit);
        hits.push(rect, hit);
    }
}

/// The rectangle of a mark `width` cells wide, `at` cells in from the left of the header's
/// text row `text`, cut to that row.
pub(in crate::tui::screens) fn mark_rect(
    text: Rect,
    at: usize,
    width: usize,
    hit: Hit,
) -> (Rect, Hit) {
    let rect = Rect {
        x: text.x.saturating_add(u16::try_from(at).unwrap_or(u16::MAX)),
        width: u16::try_from(width).unwrap_or(u16::MAX),
        ..text
    };
    (rect.intersection(text), hit)
}

/// The header of a screen whose header area is `area`, and the marks on it: what the device is,
/// whether the link is up, and the local time; each mark as its offset from the left of the
/// line, its width and the hit it answers.
///
/// Every screen draws the same header, so the other screens call this rather than building
/// their own. The wordmark says svolder's own name, so a screen wide enough to draw it opens
/// the line on the device instead of on the word. The marks go to [`push_marks`] once the
/// header is drawn.
pub(in crate::tui::screens) fn header_built(
    app: &App,
    theme: &Theme,
    area: Rect,
) -> (Line<'static>, Vec<(usize, usize, Hit)>) {
    let width = usize::from(header_text(area).width);
    if app.computer_alone() {
        return computer_header(app, theme, area);
    }
    let lead = match marked(area.width) {
        true => None,
        false => Some(Span::styled(
            format!(" {WORD}  "),
            theme.style(Role::Header),
        )),
    };
    let mut after = Vec::new();
    if let Some(build) = firmware(app) {
        after.push(Span::raw(format!(" · fw {build}")));
    }
    if let Some(unit) = app.session.unit.as_deref() {
        after.push(Span::raw(format!(" · {unit}")));
    }
    if let Some(words) = host_eq_words(app, area) {
        after.push(Span::raw(format!(" · {words}")));
    }
    after.push(Span::raw("  "));
    let mut marks = Vec::new();
    let (dot, word, role) = match app.session.connected {
        true => ("●", "connected", Role::Connected),
        false => ("○", "disconnected", Role::Disconnected),
    };
    let words = format!("{dot} {word}");
    let words = match !app.session.connected && app.session.feed_open {
        true => spinner::before(app.spinner(), &words),
        false => words,
    };
    let words = Span::styled(words, theme.style(role));
    let faults = fault_spans(app, theme);
    let mouse = mouse_span(app, theme);
    let clock = Span::raw(app.clock.clone());
    let fixed: usize = lead.iter().map(Span::width).sum::<usize>()
        + after.iter().map(Span::width).sum::<usize>()
        + words.width()
        + faults.iter().map(Span::width).sum::<usize>()
        + mouse.width()
        + 1
        + clock.width()
        + CLOCK_MARGIN;
    // The signal after the connection word is sized first, where the whole device name still
    // fits: the bars, and the reading too where the shortest warning on the readings (while the
    // link is down) still fits beside it. The reading goes first, then the bars.
    let shortest = match app.readings_old() {
        true => cells(&format!("{OLD_GAP}{STALE}")),
        false => 0,
    };
    let spare = width.saturating_sub(fixed + cells(&app.session.product) + 1);
    let signal = signal_spans(app, theme, spare, spare.saturating_sub(shortest));
    let signal_w: usize = signal.iter().map(Span::width).sum();
    // While the link is down every value on screen is from before it dropped: the header says so
    // in the warning role, in the longest words that fit after the signal and leave the device's
    // name [`NAME_KEPT`] cells, and in none where not even `stale` does.
    let old = app.readings_old().then(|| {
        let room =
            width.saturating_sub(fixed + signal_w + cells(&app.session.product).min(NAME_KEPT));
        [READINGS_OLD, READINGS_STALE, STALE]
            .into_iter()
            .map(|text| format!("{OLD_GAP}{text}"))
            .find(|text| cells(text) <= room)
            .map_or_else(Span::default, |text| {
                Span::styled(text, theme.style(Role::Warn))
            })
    });
    let old = old.unwrap_or_default();

    // The device's name gives way to everything else on the line: what follows it, the mouse
    // indicator and the clock stay whole, with a blank between, however long the name is.
    let kept: usize = lead.iter().map(Span::width).sum::<usize>()
        + after.iter().map(Span::width).sum::<usize>()
        + words.width()
        + signal.iter().map(Span::width).sum::<usize>()
        + old.width()
        + faults.iter().map(Span::width).sum::<usize>()
        + mouse.width()
        + 1
        + clock.width()
        + CLOCK_MARGIN;
    let name = match kept + 1 + cells(&app.session.product) > width {
        true => cut_cells(&app.session.product, width.saturating_sub(kept + 1)),
        false => app.session.product.clone(),
    };
    let mut spans: Vec<Span<'static>> = lead.into_iter().collect();
    spans.push(Span::styled(name, theme.style(Role::Header)));
    spans.extend(after);
    marks.push((
        Line::from(spans.clone()).width(),
        words.width() + signal.iter().map(Span::width).sum::<usize>() + old.width(),
        Hit::Connection,
    ));
    spans.push(words);
    spans.extend(signal);
    spans.push(old);
    if !faults.is_empty() {
        let before = Line::from(spans.clone()).width();
        marks.push((before, faults.iter().map(Span::width).sum(), Hit::FaultMark));
    }
    spans.extend(faults);

    let mut line = Line::from(spans);
    let tail = mouse.width() + 1 + clock.width() + CLOCK_MARGIN;
    let gap = width.saturating_sub(line.width() + tail);
    line.push_span(Span::raw(" ".repeat(gap)));
    marks.push((line.width(), mouse.width(), Hit::MouseMark));
    line.push_span(mouse);
    line.push_span(Span::raw(" "));
    line.push_span(clock);
    line.push_span(Span::raw(" ".repeat(CLOCK_MARGIN)));
    (line, marks)
}

/// The header while the computer is shown with no device open: `This computer`, the device that
/// is not open in a few words ([`computer_words`]), the computer EQ's name, the mouse indicator
/// and the clock.
///
/// The last two are always whole. On a line too short for the rest the computer EQ's words are cut
/// down to [`HOST_EQ_KEPT`] cells, then the device's name to [`NAME_KEPT`]; then the EQ's words
/// go, and last the device with its state.
fn computer_header(
    app: &App,
    theme: &Theme,
    area: Rect,
) -> (Line<'static>, Vec<(usize, usize, Hit)>) {
    let width = usize::from(header_text(area).width);
    let lead = match marked(area.width) {
        true => String::new(),
        false => format!(" {WORD}  "),
    };
    let eq = host_eq_words(app, area).map_or_else(String::new, |words| format!(" · {words}"));
    let mouse = mouse_span(app, theme);
    let tail = mouse.width() + 1 + cells(&app.clock) + CLOCK_MARGIN;
    let room = width.saturating_sub(cells(&lead) + tail + 1);
    // The most of the device's words the line has room for, first beside the least of the EQ's.
    let alone = computer_words(app, room);
    let beside = computer_words(app, room.saturating_sub(cells(&eq).min(HOST_EQ_KEPT)));
    let words = match beside == THIS_COMPUTER {
        true => alone,
        false => beside,
    };
    let left = room.saturating_sub(cells(&words));
    let eq = match cells(&eq) <= left || left >= HOST_EQ_KEPT {
        true => cut_cells(&eq, left),
        false => String::new(),
    };
    let mut line = Line::from(vec![
        Span::styled(lead, theme.style(Role::Header)),
        Span::styled(words, theme.style(Role::Header)),
        Span::raw(eq),
    ]);
    let gap = width.saturating_sub(line.width() + tail);
    line.push_span(Span::raw(" ".repeat(gap)));
    let marks = vec![(line.width(), mouse.width(), Hit::MouseMark)];
    line.push_span(mouse);
    line.push_span(Span::raw(" "));
    line.push_span(Span::raw(app.clock.clone()));
    line.push_span(Span::raw(" ".repeat(CLOCK_MARGIN)));
    (line, marks)
}

/// What a header says of the computer shown alone, in `room` cells: `This computer`, then the
/// device waited for or not opened and what became of it, its name cut to fit. A room that holds
/// fewer than [`NAME_KEPT`] cells of the name leaves the device out.
pub(in crate::tui::screens) fn computer_words(app: &App, room: usize) -> String {
    let (name, state) = match &app.session.holding {
        Some(Holding::Waiting { .. }) => (
            Some(app.session.device_name.as_str()),
            match app.waits_because() {
                Some(_) => NOT_OPENED,
                None => NOT_FOUND,
            },
        ),
        Some(Holding::Nothing { why: Some(_) }) if app.computer_failure().is_none() => {
            (not_opened(app), NOT_OPENED)
        }
        _ => return THIS_COMPUTER.to_string(),
    };
    // A failure with no device to name is still told.
    let named = name.map(|name| (name, NAME_SEP)).unwrap_or_default();
    let fixed = cells(THIS_COMPUTER) + cells(NAME_GAP) + cells(named.1) + cells(state);
    let left = room.checked_sub(fixed);
    match left.filter(|left| *left >= cells(named.0).min(NAME_KEPT)) {
        Some(left) => {
            let name = cut_cells(named.0, left);
            format!("{THIS_COMPUTER}{NAME_GAP}{name}{}{state}", named.1)
        }
        None => THIS_COMPUTER.to_string(),
    }
}

/// The device a failed open was for: the one asked for by name, else the default one or the only
/// one there is; `None` where the open had none to pick.
fn not_opened(app: &App) -> Option<&str> {
    let only = match app.devices.rows.as_slice() {
        [row] => Some(row.name.as_str()),
        _ => None,
    };
    let asked = app.session.asked.as_deref();
    asked.or(app.devices.default_device.as_deref()).or(only)
}

/// What the header calls the computer shown with no device.
const THIS_COMPUTER: &str = "This computer";
/// Between that and the device's name.
const NAME_GAP: &str = " · ";
/// Between the device's name and what became of it.
const NAME_SEP: &str = ": ";
/// What is said of a device the daemon is looking for.
const NOT_FOUND: &str = "not found, still looking";
/// What is said of a device that could not be opened; `d` shows why.
const NOT_OPENED: &str = "not opened, d says why";

/// The blanks between the connection word and the bars.
const SIGNAL_GAP: &str = "  ";
/// The four bars, shortest first.
const BARS: [char; 4] = ['\u{2582}', '\u{2584}', '\u{2586}', '\u{2588}'];

/// The signal the header carries after the connection word: the bars (the lit
/// ones in the text role, the others dim) and the reading, in the one the Status pane's
/// `Device` row shows, the bars and the dim from the rule the GNOME panel draws
/// ([`svolder_ipc::Signal::bars`], [`svolder_ipc::Signal::old`]). The reading is left out
/// first where `reading_room` is short, then the bars where `bars_room` is; no signal heard
/// leaves nothing.
fn signal_spans(
    app: &App,
    theme: &Theme,
    bars_room: usize,
    reading_room: usize,
) -> Vec<Span<'static>> {
    let Some(signal) = app.session.facts.as_ref().and_then(|f| f.signal.as_ref()) else {
        return Vec::new();
    };
    let old = signal.old(graph::wall_ms());
    let lit = usize::from(signal.bars());
    let reading = format!(
        " {}{} dBm",
        if signal.dbm < 0 {
            svolder_ipc::SIGNAL_MINUS.to_string()
        } else {
            String::new()
        },
        signal.dbm.unsigned_abs()
    );
    let bars_w = SIGNAL_GAP.len() + BARS.len();
    let dim = theme.style(Role::Dim);
    let mut spans = Vec::new();
    if bars_room < bars_w {
        return spans;
    }
    spans.push(Span::raw(SIGNAL_GAP));
    for (n, bar) in BARS.into_iter().enumerate() {
        let style = match old || n >= lit {
            true => dim,
            false => theme.style(Role::Text),
        };
        spans.push(Span::styled(bar.to_string(), style));
    }
    if reading_room >= bars_w + cells(&reading) {
        let style = match old {
            true => dim,
            false => theme.style(Role::Text),
        };
        spans.push(Span::styled(reading, style));
    }
    spans
}

/// The blank cells after the clock: the corner keeps off the window's right edge.
const CLOCK_MARGIN: usize = 1;
/// [`READINGS_OLD`] where the header has no room for it.
const READINGS_STALE: &str = "readings stale";
/// [`READINGS_STALE`] where the header has no room for that either.
const STALE: &str = "stale";
/// The cells of the device's name the header keeps before the words beside it give way.
const NAME_KEPT: usize = 8;
/// The words between the link's state and what it says of the readings.
const OLD_GAP: &str = " · ";

/// The most cells of the computer EQ's name the header keeps.
const HOST_EQ_NAME_MAX: usize = 24;
/// The fewest cells ` · Host EQ NAME` is cut to beside a device that is not open: six of the name.
const HOST_EQ_KEPT: usize = 17;

/// What the wide tier's headers say while the computer EQ is on — `Host EQ NAME`, the name cut
/// to [`HOST_EQ_NAME_MAX`] cells — or `None` below the wide tier and while it is off.
pub(in crate::tui::screens) fn host_eq_words(app: &App, area: Rect) -> Option<String> {
    let name = app.computer_preset()?;
    Tier::of(area)
        .wide
        .then(|| format!("Host EQ {}", cut_cells(&name, HOST_EQ_NAME_MAX)))
}

/// The mouse-capture indicator every header shows, dim: `mouse:on` with capture on, else
/// `mouse:off`.
pub(in crate::tui::screens) fn mouse_span(app: &App, theme: &Theme) -> Span<'static> {
    Span::styled(
        format!("mouse:{}", if app.mouse { "on" } else { "off" }),
        theme.style(Role::Stale),
    )
}

/// The firmware build the device reports, once it has reported one.
fn firmware(app: &App) -> Option<i64> {
    raw_of(app, FIRMWARE)
}

/// The header's fault glyphs: one span per active fault, each the glyph its key earns
/// followed by the control's label in lower case, all in the fault role.
fn fault_spans(app: &App, theme: &Theme) -> Vec<Span<'static>> {
    app.faults()
        .into_iter()
        .map(|fault| {
            Span::styled(
                format!(
                    " {} {}",
                    fault_glyph(&fault.key),
                    fault.label.to_lowercase()
                ),
                theme.style(Role::Fault),
            )
        })
        .collect()
}

/// The glyph one fault's key earns: the lightning bolt for over-current, the thermometer
/// for anything that names heat, and a plain warning for the rest.
fn fault_glyph(key: &str) -> &'static str {
    if key == "fault_overcurrent" {
        "⚡"
    } else if key.contains("temp") || key.contains("thermal") {
        "♨"
    } else {
        "⚠"
    }
}
