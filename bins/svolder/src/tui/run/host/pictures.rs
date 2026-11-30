// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer's pictures as the loop steers them: after each frame, every picture pane that
//! is due gets its canvas painted from the signal and handed to the picture engine, which
//! encodes it off the loop; the next frame that finds the picture ready draws it.
//!
//! Each pane keeps one canvas across frames, so the painters' scratch space is sized once; the
//! engine is given a copy to encode.

use std::time::Instant;

use ratatui::layout::{Rect, Size};
use svolder_ipc::{MeterGlow, VisualizerMode};

use crate::tui::app::{App, Screen};
use crate::tui::screens::visualizer::{needles, paint_picture, picture_key, picture_slots};
use crate::tui::theme::Rgb;
use crate::tui::theme::Theme;
use crate::tui::visualizer::paint::meters;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::pictures::PaneId;
use crate::tui::visualizer::raster::Canvas;

/// The canvases of the picture panes, by their slots in the engine.
#[derive(Default)]
pub(in crate::tui) struct Panes {
    canvases: [Option<Canvas>; 3],
    /// The Meters picture's unchanging layer, with what it was drawn for.
    meters_base: Option<(MetersBase, Canvas)>,
}

/// What a Meters base layer is good for: its pixel size, box width, glow and colours.
#[derive(PartialEq)]
struct MetersBase {
    px: (u32, u32),
    box_width: u16,
    glow: MeterGlow,
    colours: [Rgb; 5],
}

impl Panes {
    /// Hand the engine a freshly painted canvas for every pane of the screen drawn into `area`
    /// that is due at `now`, when the Visualizer is shown (off the tab the pictures held are
    /// dropped). A change of what the pictures are of (the mode) drops the pictures held first,
    /// so the next frame draws text until pictures of the new mode land.
    pub(in crate::tui) fn steer(&mut self, app: &mut App, area: Rect, theme: &Theme, now: Instant) {
        if !app.visualizer_shown() {
            if app.screen != Screen::Visualizer {
                app.vis_pictures.clear();
            }
            return;
        }
        if !app.vis_pictures.enabled() {
            return;
        }
        let key = picture_key(app);
        app.vis_pictures.set_key(key);
        let pal = VisPalette::of(theme);
        for slot in picture_slots(area, app, &pal) {
            if !app.vis_pictures.due(slot.pane, now) {
                continue;
            }
            let cells = Size::new(slot.cells.width, slot.cells.height);
            let (w, h) = app.vis_pictures.px_for(cells);
            let held = &mut self.canvases[slot.pane.slot()];
            let canvas = match held {
                Some(canvas) if canvas.size() == (w, h) => canvas,
                _ => held.insert(Canvas::new(w, h, pal.pane())),
            };
            if slot.pane == PaneId::Main && app.vis_mode() == VisualizerMode::Meters {
                let box_width = slot.cells.width.saturating_sub(2) / 2;
                let glow = app.tui.meter_glow;
                let want = MetersBase {
                    px: (w, h),
                    box_width,
                    glow,
                    colours: meters::base_colours(&pal),
                };
                if self
                    .meters_base
                    .as_ref()
                    .is_none_or(|(held, _)| *held != want)
                {
                    let mut base = Canvas::new(w, h, pal.pane());
                    meters::base(&mut base, box_width, glow, &pal);
                    self.meters_base = Some((want, base));
                }
                if let Some((_, base)) = &self.meters_base {
                    canvas.copy_from(base);
                }
                meters::dials(canvas, box_width, needles(app), glow, &pal);
            } else {
                canvas.fill_rect(0.0, 0.0, w as f32, h as f32, pal.pane(), 1.0);
                paint_picture(canvas, slot, app, &pal);
            }
            app.vis_pictures
                .submit(slot.pane, canvas.copy(), cells, now);
        }
    }
}
