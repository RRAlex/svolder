// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer screen: the header and the strip over the mode pane, which draws the mode in
//! force (Studio's own three panes, or one bordered pane for Scope, Bars, Waterfall and Meters),
//! and the Now playing pane under it. A pane with no music to draw says why instead.
//!
//! Where the terminal takes kitty pictures the panes' traces, bars, waterfall and dials are
//! drawn as pictures over the cells the text drew them in ([`picture_slots`] says which cells):
//! what is not a picture (axes, labels, lamps, borders) stays text, and a pane whose picture is
//! not ready, was built for other cells or another mode, or is under a box shows the text.

use ratatui::Frame;
use ratatui::buffer::Buffer;
use ratatui::layout::{Alignment, Constraint, Layout, Rect};
use ratatui::style::Style;
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Clear, Paragraph, Widget};
use svolder_host::vu::Reference;
use svolder_ipc::{MeterGlow, VisualizerMode, VisualizerPictures};

use crate::tui::app::{App, Screen};
use crate::tui::host::vu::Channel;
use crate::tui::layout_tier::{self, Tier};
use crate::tui::mouse::{Hit, HitMap};
use crate::tui::render::FrameId;
use crate::tui::theme::{Role, Theme};
use crate::tui::visualizer::paint::{
    bars as bars_paint, meters as meters_paint, scope as scope_paint, studio as studio_paint,
    waterfall as waterfall_paint,
};
use crate::tui::visualizer::palette::{Depth, VisPalette};
use crate::tui::visualizer::pictures::PaneId;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::text::{bars, meters, scope, studio, waterfall};

use super::device::{
    Rule, border_style, cell_window, contour, cut_cells, draw_header, frame_title, header_built,
    push_marks,
};

/// The word on the mode pane's top border that steps the mode on.
const MODE_WORD: &str = "←→ mode";
/// Rows of the Now playing pane: its borders and the one line between them.
const NOW_ROWS: u16 = 3;
/// What the Now playing line says with no player on the bus.
const NO_TRACK: &str = "—";
/// The cells of `[ − ]` and `[ + ]`.
const BRACKETED: u16 = 5;
/// The cells the Meters glow word takes, the longest of them padded to.
const GLOW_CELLS: u16 = 9;

/// The mode pane and the Now playing pane of a body.
fn panes(body: Rect, tier: Tier) -> (Rect, Rect) {
    let [pane, _, now] = Layout::vertical([
        Constraint::Min(0),
        Constraint::Length(tier.row_gap()),
        Constraint::Length(NOW_ROWS.min(body.height)),
    ])
    .areas(body);
    (pane, now)
}

/// The cells inside the Now playing pane's borders that its words fill, the margin of one cell
/// at each end left out.
fn now_room(now: Rect) -> usize {
    usize::from(now.width.saturating_sub(4))
}

/// The cells the Now playing line has for a track's words on a terminal `size` large: what the
/// line's marquee carries words longer than.
pub(crate) fn now_playing_room(size: (u16, u16)) -> usize {
    let area = Rect::new(0, 0, size.0, size.1);
    let (tier, [_, body]) = layout_tier::split(area);
    now_room(panes(body, tier).1)
}

/// The words in the pane's top border: `Visualizer · Studio`, and `Visualizer · Auto · Bars`
/// under Auto, which names the mode it has picked.
fn mode_title(app: &App) -> String {
    let mode = app.vis_mode();
    let name = mode.name();
    let name = format!("{}{}", name[..1].to_uppercase(), &name[1..]);
    match app.tui.visualizer_mode {
        VisualizerMode::Auto => format!("Visualizer · Auto · {name}"),
        _ => format!("Visualizer · {name}"),
    }
}

/// Why the pane has no music to draw, or `None` while it has.
fn missing(app: &App) -> Option<String> {
    if app.host.held_off {
        return Some("Host audio is held off by SVOLDER_HOST=off".to_string());
    }
    if !app.host_shown() {
        return Some("Host audio is off — s, Host audio, to turn it on".to_string());
    }
    if app.vis_signal.fresh(app.now) {
        return None;
    }
    // The first frames have half a second to come after the tab shows.
    if app.vis_entered.is_some_and(|at| {
        app.now.saturating_duration_since(at) < crate::tui::visualizer::signal::STALE
    }) {
        return None;
    }
    if let Some(why) = &app.capture_why {
        return Some(format!("No capture: {why}"));
    }
    Some(match app.host.daemon.is_some() {
        true => "No frames from the daemon".to_string(),
        false => "No frames from the capture".to_string(),
    })
}

/// The panes of Studio, when the mode in force is Studio with music to draw.
fn studio_panes(app: &App, pane: Rect) -> Option<[Rect; 3]> {
    match app.vis_mode() == VisualizerMode::Studio && missing(app).is_none() {
        true => studio::panes(pane),
        false => None,
    }
}

/// The blocks this screen draws over `area`: the mode pane (Studio's three panes with Studio
/// showing music) and the Now playing pane.
pub(crate) fn frames_of(area: Rect, app: &App) -> Vec<(FrameId, Rect)> {
    let (tier, [_, body]) = layout_tier::split(area);
    let (pane, now) = panes(body, tier);
    let mut frames = match studio_panes(app, pane) {
        Some(parts) => parts
            .into_iter()
            .zip(0..)
            .map(|(rect, at)| (FrameId::Studio(at), rect))
            .collect(),
        None => vec![(FrameId::Screen, pane)],
    };
    frames.push((FrameId::NowPlaying, now));
    frames
}

/// A pane of the screen that can be a picture: its slot in the picture engine and the cells it
/// covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Slot {
    pub pane: PaneId,
    pub cells: Rect,
}

/// The cells of the mode pane `pane` that a picture replaces: the text's own drawing area less
/// what stays text. Scope and Waterfall take the whole interior; Bars the segment rows of the
/// centred block, not the spare rows or the floor and Hz rows; Meters the faces (side edges
/// included) between the boxes' top and bottom edges.
fn main_cells(mode: VisualizerMode, inner: Rect) -> Option<Rect> {
    match mode {
        VisualizerMode::Scope | VisualizerMode::Waterfall => Some(inner),
        VisualizerMode::Bars => {
            let (top, segs) = bars::segment_rows(usize::from(inner.height))?;
            Some(Rect {
                y: inner.y + top as u16,
                height: segs as u16,
                ..inner
            })
        }
        VisualizerMode::Meters => {
            let l = meters::layout(inner);
            (l.box_width != 0).then_some(Rect {
                x: inner.x + l.left,
                y: inner.y + l.top + 1,
                width: 2 * l.box_width + 2,
                height: l.face_rows,
            })
        }
        VisualizerMode::Studio | VisualizerMode::Auto => None,
    }
}

/// The panes of the screen at `area` that are pictures where the terminal takes them: none unless
/// the setting is `auto` (read live, so turning it off draws text at once), the palette has
/// colour (a picture's placeholders are named by a true colour sent at any depth; inside tmux,
/// which may map that colour to an index, only a true-colour palette will do) and the screen has
/// music to draw. The same cells are what a picture is built for and drawn over.
pub(crate) fn picture_slots(area: Rect, app: &App, pal: &VisPalette) -> Vec<Slot> {
    if app.tui.visualizer_pictures != VisualizerPictures::Auto
        || pal.depth() == Depth::Mono
        || (app.vis_pictures.tmux() && pal.depth() != Depth::Full)
        || !crate::tui::render::fits(area)
        || missing(app).is_some()
    {
        return Vec::new();
    }
    let (tier, [_, body]) = layout_tier::split(area);
    let (pane, _) = panes(body, tier);
    let wave = app.vis_signal.has_wave();
    let slots = match studio_panes(app, pane) {
        Some([scope_pane, spectrum_pane, _]) => vec![
            wave.then(|| studio::scope_traces(scope_pane))
                .flatten()
                .map(|cells| (PaneId::StudioScope, cells)),
            studio::spectrum_area(spectrum_pane).map(|cells| (PaneId::StudioSpectrum, cells)),
        ],
        None => {
            let mode = app.vis_mode();
            let shown = mode != VisualizerMode::Scope || wave;
            vec![
                main_cells(mode, tier.block().inner(pane))
                    .filter(|_| shown)
                    .map(|cells| (PaneId::Main, cells)),
            ]
        }
    };
    slots
        .into_iter()
        .flatten()
        .filter(|(_, cells)| !cells.is_empty())
        .map(|(pane, cells)| Slot { pane, cells })
        .collect()
}

/// The cells the text Waterfall fills on a screen of `area`, when that is what the mode pane
/// shows with nothing over it: the Visualizer tab with music to draw, the Waterfall in force,
/// no box open and no picture in its place.
pub(crate) fn waterfall_text(area: Rect, app: &App, theme: &Theme) -> Option<Rect> {
    let shown = app.visualizer_shown()
        && app.vis_mode() == VisualizerMode::Waterfall
        && crate::tui::render::fits(area)
        && missing(app).is_none()
        && (!app.vis_pictures.enabled()
            || picture_slots(area, app, &VisPalette::of(theme)).is_empty());
    if !shown {
        return None;
    }
    let (tier, [_, body]) = layout_tier::split(area);
    let (pane, _) = panes(body, tier);
    let cells = pane_block(app, theme, &mode_title(app), tier).inner(pane);
    (!cells.is_empty()).then_some(cells)
}

/// What the pictures held are of: the mode in force, and in Meters the glow. A picture drawn for
/// another key is not drawn.
pub(crate) fn picture_key(app: &App) -> u64 {
    let mode = match app.vis_mode() {
        VisualizerMode::Studio => 1,
        VisualizerMode::Scope => 2,
        VisualizerMode::Bars => 3,
        VisualizerMode::Waterfall => 4,
        VisualizerMode::Meters => 5,
        VisualizerMode::Auto => 6,
    };
    let glow = match (app.vis_mode(), app.tui.meter_glow) {
        (VisualizerMode::Meters, MeterGlow::Subtle) => 1,
        (VisualizerMode::Meters, MeterGlow::Filament) => 2,
        (VisualizerMode::Meters, MeterGlow::Backlight) => 3,
        _ => 0,
    };
    mode * 4 + glow
}

/// The needles of the two meters: the engine's own, or none while nothing is captured.
pub(crate) fn needles(app: &App) -> [Option<Channel>; 2] {
    match app.host.capturing {
        true => {
            let [left, right] = app.host.vu.at(app.now);
            [Some(left), Some(right)]
        }
        false => [None, None],
    }
}

/// Paint the picture of `slot` on `c`, whose size is what the engine gave for the slot's cells.
pub(crate) fn paint_picture(c: &mut Canvas, slot: Slot, app: &App, pal: &VisPalette) {
    let signal = &app.vis_signal;
    match (slot.pane, app.vis_mode()) {
        (PaneId::StudioScope, _) => studio_paint::scope(c, signal, pal),
        (PaneId::StudioSpectrum, _) => studio_paint::spectrum(c, signal, pal),
        (PaneId::Main, VisualizerMode::Scope) => scope_paint::paint(c, signal, pal),
        (PaneId::Main, VisualizerMode::Bars) => bars_paint::paint(c, &signal.bars(), pal),
        (PaneId::Main, VisualizerMode::Waterfall) => {
            // Two steps to a cell row, padded with empty rows while the history is short.
            let steps = usize::from(slot.cells.height) * 2;
            let mut rows = signal.waterfall(c.size().0 as usize, steps);
            rows.resize(steps, Vec::new());
            waterfall_paint::paint(c, &rows, pal);
        }
        (PaneId::Main, VisualizerMode::Meters) => {
            let box_width = slot.cells.width.saturating_sub(2) / 2;
            meters_paint::paint(c, box_width, needles(app), app.tui.meter_glow, pal);
        }
        (PaneId::Main, _) => {}
    }
}

/// Draw the pictures that are ready over the text `draw` made: each one over its cells, which
/// are cleared first. Nothing is drawn under a box, which would cover a picture's first cell
/// (the one that carries it to the terminal), or for pictures built for another mode.
fn draw_pictures(buf: &mut Buffer, area: Rect, app: &App, pal: &VisPalette) {
    if app.modal_open() || app.vis_pictures.key() != picture_key(app) {
        return;
    }
    for slot in picture_slots(area, app, pal) {
        if app.vis_pictures.ready(slot.pane, slot.cells) {
            Clear.render(slot.cells, buf);
            app.vis_pictures.render(slot.pane, slot.cells, buf);
        }
    }
}

/// Draw the Visualizer screen into `area`.
pub fn draw(frame: &mut Frame, area: Rect, app: &App, theme: &Theme, hits: &mut HitMap) {
    let (tier, [header, body]) = layout_tier::split(area);
    let (line, marks) = header_built(app, theme, header);
    draw_header(
        frame,
        header,
        theme,
        line,
        &Rule::Tabs {
            current: Screen::Visualizer,
            has_tone: app.tone_spec().is_some(),
            has_telemetry: app.device_known(),
        },
        hits,
    );
    push_marks(hits, header, marks);

    let (pane, now) = panes(body, tier);
    let title = mode_title(app);
    let pal = VisPalette::of(theme);
    let mode = app.vis_mode();
    let message = missing(app);
    match (&message, studio_panes(app, pane)) {
        (None, Some([scope_pane, ..])) => {
            let readout = app.measures.readout();
            studio::draw(
                frame.buffer_mut(),
                pane,
                &app.vis_signal,
                &readout,
                &pal,
                tier,
                &title,
            );
            hits.push(title_row(scope_pane), Hit::Tab(Screen::Device));
            hits.push(mode_word(scope_pane), Hit::VisMode);
            if let Some(why) = app.vis_pictures.why_off() {
                bottom_note(frame.buffer_mut(), pane, why, &pal);
            }
        }
        _ => {
            let block = pane_block(app, theme, &title, tier);
            let inner = block.inner(pane);
            frame.render_widget(block, pane);
            hits.push(title_row(pane), Hit::Tab(Screen::Device));
            hits.push(mode_word(pane), Hit::VisMode);
            match &message {
                Some(words) => say(frame, inner, words, theme),
                None => draw_mode(frame, inner, mode, app, &pal, hits),
            }
        }
    }
    if message.is_none() {
        draw_pictures(frame.buffer_mut(), area, app, &pal);
    }
    draw_now_playing(frame, now, app, theme);
}

/// `why` on the bottom border of `pane`, at its left.
fn bottom_note(buf: &mut Buffer, pane: Rect, why: &str, pal: &VisPalette) {
    if pane.height < 2 {
        return;
    }
    let room = usize::from(pane.width.saturating_sub(4));
    buf.set_stringn(
        pane.x + 2,
        pane.bottom() - 1,
        format!(" {why} "),
        room,
        pal.role_style(Role::Dim),
    );
}

/// The top border row of `pane`.
fn title_row(pane: Rect) -> Rect {
    Rect {
        height: 1.min(pane.height),
        ..pane
    }
}

/// The cells of `←→ mode` on the top border of `pane`, which end two cells short of its
/// right edge.
fn mode_word(pane: Rect) -> Rect {
    let width = MODE_WORD.chars().count() as u16;
    Rect {
        x: pane.right().saturating_sub(2 + width),
        width,
        ..title_row(pane)
    }
    .intersection(pane)
}

/// The bordered block of the mode pane, titled `title` with `←→ mode` on its right.
fn pane_block(app: &App, theme: &Theme, title: &str, tier: Tier) -> Block<'static> {
    let mut block = tier
        .block()
        .border_style(contour(app, theme, true, border_style(app, theme)))
        .title(Span::styled(format!(" {title} "), frame_title(theme)))
        .title(Line::from(format!(" {MODE_WORD} ")).right_aligned());
    if let Some(why) = app.vis_pictures.why_off() {
        block = block.title_bottom(Span::styled(format!(" {why} "), theme.style(Role::Dim)));
    }
    block
}

/// `words` in the middle of `area`, dim.
fn say(frame: &mut Frame, area: Rect, words: &str, theme: &Theme) {
    if area.is_empty() {
        return;
    }
    let row = Rect {
        y: area.y + area.height / 2,
        height: 1,
        ..area
    };
    frame.render_widget(
        Paragraph::new(Span::styled(words.to_string(), theme.style(Role::Dim)))
            .alignment(Alignment::Center),
        row,
    );
}

/// Draw `mode`'s text into `area`, the inside of the mode pane's block.
fn draw_mode(
    frame: &mut Frame,
    area: Rect,
    mode: VisualizerMode,
    app: &App,
    pal: &VisPalette,
    hits: &mut HitMap,
) {
    let buf = frame.buffer_mut();
    match mode {
        VisualizerMode::Scope => scope::draw(buf, area, &app.vis_signal, pal),
        VisualizerMode::Bars => bars::draw(buf, area, &app.vis_signal, pal),
        VisualizerMode::Waterfall => waterfall::draw(buf, area, &app.vis_signal, pal),
        VisualizerMode::Meters => {
            let reference = Reference::new(i32::from(app.tui.vu_reference));
            let needles = match app.host.capturing {
                true => {
                    let [left, right] = app.host.vu.at(app.now);
                    [Some(left), Some(right)]
                }
                false => [None, None],
            };
            meters::draw(buf, area, needles, reference, app.tui.meter_glow, pal);
            meter_hits(area, reference, hits);
        }
        // Studio draws its own panes, and Auto is never the mode in force.
        VisualizerMode::Studio | VisualizerMode::Auto => {}
    }
}

/// Record the Meters mode's `[ − ]`, `[ + ]` and glow word, where its layout puts them in `area`.
fn meter_hits(area: Rect, reference: Reference, hits: &mut HitMap) {
    let layout = meters::layout(area);
    if layout.box_width == 0 {
        return;
    }
    let controls = layout.controls(reference);
    let row = area.y + layout.reference_row;
    let word = |col: u16, width: u16| Rect::new(area.x + col, row, width, 1).intersection(area);
    hits.push(word(controls.minus_col, BRACKETED), Hit::VuRef(-1));
    hits.push(word(controls.plus_col, BRACKETED), Hit::VuRef(1));
    hits.push(word(controls.glow_col, GLOW_CELLS), Hit::Glow);
}

/// The Now playing pane: the followed track's title, artist and genres, with the player's name
/// on the right of the top border.
fn draw_now_playing(frame: &mut Frame, area: Rect, app: &App, theme: &Theme) {
    let identity = app
        .host
        .playing
        .as_ref()
        .map(|playing| playing.identity.clone())
        .filter(|name| !name.is_empty());
    let mut block = Block::bordered()
        .border_style(contour(app, theme, false, border_style(app, theme)))
        .title(Span::styled(" Now playing ", frame_title(theme)));
    if let Some(name) = identity {
        block = block.title(Line::from(format!(" {name} ")).right_aligned());
    }
    let inner = block.inner(area);
    frame.render_widget(block, area);
    if inner.is_empty() {
        return;
    }
    let room = now_room(area);
    let line = match app.host.now_playing() {
        None => Line::from(Span::styled(NO_TRACK, theme.style(Role::Dim))),
        Some(words) => Line::from(match crate::tui::screens::device::cells(&words) <= room {
            true => words,
            false if !app.tui.scroll_long_lines => cut_cells(&words, room),
            false => {
                let travel = crate::tui::screens::device::cells(&words) - room;
                cell_window(&words, app.host.marquee.at(travel), room)
            }
        }),
    };
    let text = Rect {
        x: inner.x + 1,
        width: inner.width.saturating_sub(2),
        ..inner
    };
    frame.render_widget(Paragraph::new(line).style(Style::default()), text);
}

#[cfg(test)]
mod pictures_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod waterfall_tests;
