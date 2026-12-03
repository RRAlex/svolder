// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer screen with pictures: drawn over the cells the text drew where one is ready,
//! the text where none is, and what is not a picture left as text.

use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui_image::picker::{Picker, ProtocolType};
use svolder_host::Frame;
use svolder_host::analysis::{WAVE_HALF, WAVE_LEN};
use svolder_ipc::{ColorDepth, VisualizerMode, VisualizerPictures};

use super::{Slot, picture_slots};
use crate::tui::app::{App, Screen};
use crate::tui::run::PicturePanes;
use crate::tui::test_support::{app_showing, frame_with_theme, text, theme_for};
use crate::tui::theme::Theme;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::pictures::{PaneId, Pictures};

/// The character kitty's unicode placeholders are drawn with.
const PLACEHOLDER: char = '\u{10EEEE}';

fn music() -> Frame {
    let mut wave = [0i8; WAVE_LEN];
    for i in 0..WAVE_HALF {
        let phase = std::f32::consts::TAU * 4.0 * i as f32 / WAVE_HALF as f32;
        wave[i] = (0.6 * phase.sin() * 127.0) as i8;
        wave[WAVE_HALF + i] = (0.5 * phase.sin() * 127.0) as i8;
    }
    Frame {
        capture_ms: 0,
        left: std::array::from_fn(|i| 200u8.saturating_sub((i * 3) as u8)),
        right: std::array::from_fn(|i| 190u8.saturating_sub((i * 3) as u8)),
        levels: [180, 170, 200, 190],
        beat: false,
        bpm: None,
        phase: 0,
        wave,
    }
}

#[expect(deprecated, reason = "the cell size is given, as the probe does")]
fn kitty_picker() -> Picker {
    let mut picker = Picker::from_fontsize((10, 20).into());
    picker.set_protocol_type(ProtocolType::Kitty);
    picker
}

/// The engine on a kitty terminal outside tmux: `Picker::from_fontsize` reads `TMUX` from the real
/// environment, so the flag is set here, not taken from it.
fn kitty_pictures() -> Pictures {
    Pictures::new(Some(&kitty_picker()), VisualizerPictures::Auto).in_tmux(false)
}

/// An app on the Visualizer screen in `mode`, hearing music, on a kitty terminal.
fn playing(mode: VisualizerMode) -> App {
    let mut app = app_showing(Screen::Visualizer);
    app.host.linked = true;
    app.tui.visualizer_mode = mode;
    app.vis_pictures = Box::new(kitty_pictures());
    let now = app.now;
    app.heard_vis_frame(&music(), true, now);
    app
}

fn theme() -> Theme {
    theme_for("amber", ColorDepth::TrueColor)
}

fn shown(app: &App, width: u16, height: u16) -> Buffer {
    frame_with_theme(app, width, height, &theme())
}

fn slots(app: &App, width: u16, height: u16) -> Vec<Slot> {
    picture_slots(
        Rect::new(0, 0, width, height),
        app,
        &VisPalette::of(&theme()),
    )
}

/// What the loop does after a frame, then the encodes it started finish: `round` spaces the
/// steps a second apart so each finds its panes due.
async fn build(app: &mut App, panes: &mut PicturePanes, size: (u16, u16), round: u32) {
    let now = Instant::now() + Duration::from_secs(u64::from(round) * 10);
    panes.steer(app, Rect::new(0, 0, size.0, size.1), &theme(), now);
    app.vis_pictures.settled().await;
}

fn cells(rect: Rect) -> impl Iterator<Item = (u16, u16)> {
    (rect.y..rect.bottom()).flat_map(move |y| (rect.x..rect.right()).map(move |x| (x, y)))
}

fn placeholders(buf: &Buffer, rect: Rect) -> usize {
    cells(rect)
        .filter(|&(x, y)| buf[(x, y)].symbol().contains(PLACEHOLDER))
        .count()
}

fn braille(buf: &Buffer, rect: Rect) -> usize {
    cells(rect)
        .filter(|&(x, y)| {
            buf[(x, y)]
                .symbol()
                .chars()
                .any(|c| ('\u{2801}'..='\u{28ff}').contains(&c))
        })
        .count()
}

fn whole(buf: &Buffer) -> Rect {
    Rect::new(0, 0, buf.area.width, buf.area.height)
}

fn only(slots: &[Slot], pane: PaneId) -> Rect {
    slots
        .iter()
        .find(|slot| slot.pane == pane)
        .unwrap_or_else(|| panic!("a slot for {pane:?} in {slots:?}"))
        .cells
}

/// With a picture ready the main pane's cells are the picture's placeholders, the first one
/// carrying the transmission over exactly those cells, and the rest of the screen stays text.
#[tokio::test]
async fn picture_over_main_pane_when_ready() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    let buf = shown(&app, 80, 24);
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
    assert_eq!(braille(&buf, rect), 0, "text left under the picture");
    let first = buf[(rect.x, rect.y)].symbol();
    let placed = format!(",c={},r={},f=32,", rect.width, rect.height);
    assert!(first.contains(&placed), "{first:.100?}");
    assert_eq!(placeholders(&buf, whole(&buf)), placeholders(&buf, rect));
    let rows = text(&buf);
    assert!(rows[2].contains("Visualizer · Scope"), "{}", rows[2]);
    assert!(rows[2].contains("←→ mode"), "{}", rows[2]);
    assert!(rows.iter().any(|row| row.contains("Now playing")));
}

/// Until the first picture lands the pane is the text mode.
#[tokio::test]
async fn text_until_the_first_picture() {
    let mut app = playing(VisualizerMode::Scope);
    let buf = shown(&app, 80, 24);
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    assert_eq!(placeholders(&buf, whole(&buf)), 0);
    assert!(braille(&buf, rect) > 20, "the traces are text");
    // An encode that has not finished is no picture either.
    let mut panes = PicturePanes::default();
    panes.steer(&mut app, whole(&buf), &theme(), Instant::now());
    assert_eq!(placeholders(&shown(&app, 80, 24), whole(&buf)), 0);
    app.vis_pictures.settled().await;
    assert!(placeholders(&shown(&app, 80, 24), whole(&buf)) > 0);
}

/// A picture is drawn only over the cells it was built for: a resize draws the text until the
/// picture of the new size lands.
#[tokio::test]
async fn resize_drops_the_picture_until_rebuilt() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    assert!(placeholders(&shown(&app, 80, 24), Rect::new(0, 0, 80, 24)) > 0);
    let bigger = shown(&app, 100, 30);
    assert_eq!(placeholders(&bigger, whole(&bigger)), 0, "a stale picture");
    let rect = only(&slots(&app, 100, 30), PaneId::Main);
    assert!(braille(&bigger, rect) > 20);
    build(&mut app, &mut panes, (100, 30), 1).await;
    let again = shown(&app, 100, 30);
    assert_eq!(
        placeholders(&again, rect),
        usize::from(rect.width * rect.height)
    );
    // Back at the first size the picture of the second does not fit either.
    let back = shown(&app, 80, 24);
    assert_eq!(placeholders(&back, whole(&back)), 0);
}

/// A mode change never shows the old mode's picture, even where the cells are the same (Scope
/// and Waterfall take the whole pane): text first, then the new mode's picture.
#[tokio::test]
async fn mode_change_draws_text_first() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    assert!(placeholders(&shown(&app, 80, 24), Rect::new(0, 0, 80, 24)) > 0);
    app.tui.visualizer_mode = VisualizerMode::Waterfall;
    let buf = shown(&app, 80, 24);
    assert_eq!(
        placeholders(&buf, whole(&buf)),
        0,
        "the scope's picture under Waterfall"
    );
    assert!(
        text(&buf).iter().any(|row| row.contains('▀')),
        "the waterfall as text"
    );
    // The loop steers after that frame; the encode of the new mode lands, and only then is a
    // picture drawn.
    build(&mut app, &mut panes, (80, 24), 1).await;
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    let buf = shown(&app, 80, 24);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
}

/// A box over the screen covers the pictures: nothing is drawn under it (so a picture's one
/// transmission is not spent on a cell the box covers), and they are back when it closes.
#[tokio::test]
async fn a_box_over_the_screen_covers_the_picture() {
    let mut app = playing(VisualizerMode::Bars);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    app.overlays.help_open = true;
    let buf = shown(&app, 80, 24);
    assert_eq!(placeholders(&buf, whole(&buf)), 0);
    app.overlays.help_open = false;
    let buf = shown(&app, 80, 24);
    assert!(placeholders(&buf, whole(&buf)) > 0);
    // The picture's transmission was not spent under the box: the first frame after it holds it.
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    assert!(buf[(rect.x, rect.y)].symbol().contains("a=T,U=1"));
}

/// Studio's axes, labels and borders stay text around the two pictures.
#[tokio::test]
async fn studio_axes_stay_text() {
    let mut app = playing(VisualizerMode::Studio);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    let all = slots(&app, 80, 24);
    let (scope, spectrum) = (
        only(&all, PaneId::StudioScope),
        only(&all, PaneId::StudioSpectrum),
    );
    let buf = shown(&app, 80, 24);
    for rect in [scope, spectrum] {
        assert_eq!(
            placeholders(&buf, rect),
            usize::from(rect.width * rect.height)
        );
    }
    assert_eq!(
        placeholders(&buf, whole(&buf)),
        placeholders(&buf, scope) + placeholders(&buf, spectrum)
    );
    let joined = text(&buf).join("\n");
    for kept in [
        "L ", "R ", "20 ms", "  0 ", "-72 ", "1k", "10k", "Readout", "Spectrum",
    ] {
        assert!(joined.contains(kept), "{kept:?} gone from\n{joined}");
    }
    assert_eq!(braille(&buf, scope) + braille(&buf, spectrum), 0);
}

/// Bars: the picture covers the bars, and the floor row and the Hz row under them stay text.
#[tokio::test]
async fn bars_floor_and_hz_row_stay_text() {
    let mut app = playing(VisualizerMode::Bars);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    let buf = shown(&app, 80, 24);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
    let rows = text(&buf);
    let (floor, hz) = (usize::from(rect.bottom()), usize::from(rect.bottom()) + 1);
    assert!(rows[floor].contains("────"), "{}", rows[floor]);
    assert!(
        rows[hz].contains("125") && rows[hz].contains("8k"),
        "{}",
        rows[hz]
    );
    assert!(
        rows.iter().all(|row| !row.contains('▃')),
        "bar text under pictures"
    );
}

/// Bars on a tall terminal: the picture covers the segment rows of the centred block, and the
/// floor row and the Hz row stay text right under it.
#[tokio::test]
async fn bars_picture_follows_the_centred_block() {
    let mut app = playing(VisualizerMode::Bars);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (120, 60), 0).await;
    let rect = only(&slots(&app, 120, 60), PaneId::Main);
    assert_eq!(rect.height, 30, "the 30-segment cap");
    let buf = shown(&app, 120, 60);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
    let rows = text(&buf);
    let (floor, hz) = (usize::from(rect.bottom()), usize::from(rect.bottom()) + 1);
    assert!(rows[floor].contains("────"), "{}", rows[floor]);
    assert!(rows[hz].contains("125"), "{}", rows[hz]);
}

/// Meters: the picture covers exactly the faces' rows between the boxes' top and bottom edges,
/// side edges included; the edges, the lamp row and the reference row stay text.
#[tokio::test]
async fn meters_picture_covers_the_faces_only() {
    let mut app = playing(VisualizerMode::Meters);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    let buf = shown(&app, 80, 24);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
    assert_eq!(placeholders(&buf, whole(&buf)), placeholders(&buf, rect));
    // The box edges above and below, in text, at the picture's left edge.
    assert_eq!(buf[(rect.x, rect.y - 1)].symbol(), "╭");
    assert_eq!(buf[(rect.x, rect.bottom())].symbol(), "╰");
    let rows = text(&buf);
    assert!(
        rows[usize::from(rect.bottom()) + 1].contains("PEAK"),
        "the lamp row"
    );
    let reference = rows[usize::from(rect.bottom()) + 3].clone();
    assert!(
        reference.contains("[ + ]") && reference.contains("glow"),
        "{reference}"
    );
}

/// Turning the setting off draws text at once, pictures built or not.
#[tokio::test]
async fn setting_off_draws_text_at_once() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    assert!(placeholders(&shown(&app, 80, 24), Rect::new(0, 0, 80, 24)) > 0);
    app.tui.visualizer_pictures = VisualizerPictures::Off;
    let buf = shown(&app, 80, 24);
    assert_eq!(placeholders(&buf, whole(&buf)), 0);
    assert!(braille(&buf, whole(&buf)) > 20);
}

/// Monochrome draws no picture panes; 256 and 16 colours do; inside tmux only true colour does.
#[test]
fn no_pictures_in_mono_or_in_tmux_below_true_colour() {
    let app = playing(VisualizerMode::Studio);
    assert!(!slots(&app, 80, 24).is_empty());
    let mono = Theme::new(true);
    let at = |app: &App, theme: &Theme| {
        picture_slots(Rect::new(0, 0, 80, 24), app, &VisPalette::of(theme))
    };
    let depths = [
        theme_for("amber", ColorDepth::Ansi256),
        theme_for("amber", ColorDepth::Ansi16),
    ];
    for theme in &depths {
        assert!(!at(&app, theme).is_empty());
    }
    assert!(at(&app, &mono).is_empty());
    let mut tmux = playing(VisualizerMode::Studio);
    *tmux.vis_pictures =
        Pictures::new(Some(&kitty_picker()), VisualizerPictures::Auto).in_tmux(true);
    assert!(!at(&tmux, &theme()).is_empty());
    for theme in depths.iter().chain([&mono]) {
        assert!(at(&tmux, theme).is_empty());
    }
    let mut silent = playing(VisualizerMode::Scope);
    silent.host.linked = false;
    assert!(slots(&silent, 80, 24).is_empty());
    // Too small a terminal draws no screen at all.
    assert!(slots(&app, 79, 24).is_empty());
    assert!(slots(&app, 80, 23).is_empty());
}

/// Waterfall: the painter is given two steps to a cell row, padded with empty rows while the
/// history is short, so a new history does not stretch over the whole picture.
#[tokio::test]
async fn waterfall_gets_two_steps_per_row_padded() {
    let mut app = playing(VisualizerMode::Waterfall);
    // A short history: a few steps, far under the two to a row the pane has.
    let began = app.now;
    for k in 1..6 {
        app.heard_vis_frame(&music(), true, began + Duration::from_millis(70 * k));
    }
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    let rect = only(&slots(&app, 80, 24), PaneId::Main);
    let buf = shown(&app, 80, 24);
    assert_eq!(
        placeholders(&buf, rect),
        usize::from(rect.width * rect.height)
    );
    let pal = VisPalette::of(&theme());
    let mut canvas = crate::tui::visualizer::raster::Canvas::new(400, 200, pal.pane());
    let slot = Slot {
        pane: PaneId::Main,
        cells: Rect::new(0, 0, 40, 10),
    };
    super::paint_picture(&mut canvas, slot, &app, &pal);
    let [r, g, b, _] = canvas.pixel(200, 199);
    assert_eq!(
        (r, g, b),
        pal.pane(),
        "the bottom rows are padding, not a stretched step"
    );
    let lit =
        (0..40).any(|y| canvas.pixel(200, y)[..3] != [pal.pane().0, pal.pane().1, pal.pane().2]);
    assert!(lit, "the newest step is at the top");
}

/// Pictures turned off for being slow say so on the pane's bottom border, in the mode panes and
/// Studio alike.
#[test]
fn pictures_off_reason_on_the_bottom_border() {
    for mode in [VisualizerMode::Bars, VisualizerMode::Studio] {
        let mut app = playing(mode);
        let buf = shown(&app, 80, 24);
        assert!(!text(&buf).join("\n").contains("slow to take pictures"));
        for _ in 0..3 {
            app.vis_pictures.flushed(Duration::from_millis(41), true);
        }
        let rows = text(&shown(&app, 80, 24));
        let bottom = rows
            .iter()
            .position(|row| row.contains("text: the terminal is slow to take pictures"))
            .unwrap_or_else(|| panic!("{mode:?}: {rows:#?}"));
        assert!(rows[bottom].contains('└'), "{}", rows[bottom]);
    }
}

/// Off the Visualizer, or under a box, nothing is painted or encoded, and the pictures held are
/// dropped when the screen is another one.
#[tokio::test]
async fn no_encodes_off_the_tab_or_under_a_box() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    assert!(app.vis_pictures.picture(PaneId::Main).is_some());
    let far = Instant::now() + Duration::from_secs(1000);

    app.overlays.help_open = true;
    app.vis_pictures.clear();
    panes.steer(&mut app, Rect::new(0, 0, 80, 24), &theme(), far);
    assert!(app.vis_pictures.due(PaneId::Main, far));
    app.vis_pictures.settled().await;
    assert!(app.vis_pictures.picture(PaneId::Main).is_none());

    app.overlays.help_open = false;
    app.screen = Screen::Device;
    app.vis_pictures.clear();
    panes.steer(&mut app, Rect::new(0, 0, 80, 24), &theme(), far);
    assert!(app.vis_pictures.due(PaneId::Main, far));
    app.vis_pictures.settled().await;
    assert!(app.vis_pictures.picture(PaneId::Main).is_none());
}

/// Leaving the Visualizer clears the pictures held, so none flashes on return.
#[tokio::test]
async fn leaving_the_tab_clears_the_pictures() {
    let mut app = playing(VisualizerMode::Scope);
    let mut panes = PicturePanes::default();
    build(&mut app, &mut panes, (80, 24), 0).await;
    assert!(app.vis_pictures.picture(PaneId::Main).is_some());
    app.screen = Screen::Device;
    let now = Instant::now() + Duration::from_secs(1000);
    panes.steer(&mut app, Rect::new(0, 0, 80, 24), &theme(), now);
    assert!(app.vis_pictures.picture(PaneId::Main).is_none());
}

/// Meters on tall panes: the picture follows the centred faces, the blank rows above are at most
/// one more than below, and an 80x24 terminal has none to spare.
#[tokio::test]
async fn meters_picture_follows_the_centred_block() {
    for (cols, rows) in [(120u16, 40u16), (120, 60)] {
        let mut app = playing(VisualizerMode::Meters);
        let mut panes = PicturePanes::default();
        build(&mut app, &mut panes, (cols, rows), 0).await;
        let rect = only(&slots(&app, cols, rows), PaneId::Main);
        let buf = shown(&app, cols, rows);
        assert_eq!(
            placeholders(&buf, rect),
            usize::from(rect.width * rect.height)
        );
        assert_eq!(buf[(rect.x, rect.y - 1)].symbol(), "╭");
        assert_eq!(buf[(rect.x, rect.bottom())].symbol(), "╰");
        let lines = text(&buf);
        let reference = lines
            .iter()
            .position(|l| l.contains("glow:"))
            .expect("the reference row");
        assert_eq!(reference, usize::from(rect.bottom()) + 3);
        // Rows of spare space: those between the pane's top border and the box's top edge, and
        // those between the reference row and the pane's bottom border.
        let border = lines
            .iter()
            .position(|l| l.contains("Visualizer · Meters"))
            .expect("the pane's title");
        let above = usize::from(rect.y) - 1 - (border + 1);
        let below = lines[reference + 1..]
            .iter()
            .take_while(|l| !l.contains('└'))
            .count();
        assert!(above > 0, "{cols}x{rows}: spare rows above");
        assert!(
            above == below || above == below + 1,
            "{cols}x{rows}: {above} above, {below} below"
        );
    }
}
