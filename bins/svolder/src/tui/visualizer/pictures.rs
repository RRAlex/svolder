// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The kitty picture engine for the visualizer's panes: each pane's canvas is encoded off the
//! loop into a kitty protocol picture with a fixed image id and placement id (a re-sent picture
//! replaces the last one and its placement, so nothing piles up in the terminal), about 30 times
//! a second a pane, and a terminal that is slow to take them is given text instead.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::layout::{Rect, Size};
use ratatui_image::picker::{Capability, Picker, ProtocolType};
use svolder_ipc::VisualizerPictures;
use tokio::sync::mpsc;

use super::kitty::Picture;
use super::raster::Canvas;

/// The kitty image id of the first pane; each pane adds its own number, so a pane's picture always
/// replaces its own.
pub const ID_BASE: u32 = 0x00A7_5600;

/// The time between two pictures of one pane: one a frame at the loop's fast pace (33 ms).
const MIN_GAP: Duration = Duration::from_millis(33);

/// How much sooner than [`MIN_GAP`] a frame may come and still be given a picture: the loop's
/// frames land a millisecond or two either side of its pace, and one that came just short of the
/// gap would otherwise wait a whole frame more.
const EARLY: Duration = Duration::from_millis(4);

/// The longest side of a picture in pixels; the terminal scales it to the cells.
const MAX_PX: (u32, u32) = (1024, 512);

/// A flush that carried a picture and took longer than this was slow.
const SLOW_FLUSH: Duration = Duration::from_millis(40);

/// Consecutive slow flushes that turn pictures off.
const SLOW_LIMIT: u8 = 3;

/// The cell size assumed when no picker says.
const DEFAULT_CELL: (u32, u32) = (10, 20);

/// The text under a pane when pictures went off for being slow.
const SLOW_WHY: &str = "text: the terminal is slow to take pictures";

/// A pane that draws a picture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaneId {
    /// The one pane of Scope, Bars, Waterfall and Meters.
    Main,
    /// Studio's scope.
    StudioScope,
    /// Studio's spectrum.
    StudioSpectrum,
}

impl PaneId {
    /// The pane's slot, which is also what its kitty id adds to [`ID_BASE`].
    pub fn slot(self) -> usize {
        match self {
            PaneId::Main => 0,
            PaneId::StudioScope => 1,
            PaneId::StudioSpectrum => 2,
        }
    }
}

/// What one pane holds.
#[derive(Default)]
struct Pane {
    /// When its last picture was submitted.
    last: Option<Instant>,
    /// Whether an encode of it is running.
    in_flight: bool,
    /// The newest picture that finished.
    picture: Option<Picture>,
    /// How many pictures of this pane have landed since the last [`Pictures::clear`]: the
    /// current picture's number.
    serial: u64,
    /// The newest picture number whose first transmission a flush has carried.
    sent: u64,
    /// Bumped by [`Pictures::clear`]: an encode that began before it is not taken.
    generation: u64,
}

/// What an encode task hands back: its pane's slot, the generation it began in, and the
/// picture.
type Done = (usize, u64, Picture);

/// The picture number and cells a pane's picture was last rendered with, per slot.
type Drew = [Option<(u64, Rect)>; 3];

/// The pictures of the Visualizer's panes.
pub struct Pictures {
    /// The terminal takes the kitty protocol and the setting asks for pictures.
    wanted: bool,
    /// The cell size in pixels.
    cell: (u32, u32),
    is_tmux: bool,
    /// Whether the terminal answered that it inflates zlib-compressed transmissions.
    compress: bool,
    /// Consecutive slow flushes that carried a picture.
    slow: u8,
    /// Pictures went off for the session.
    fallen_back: bool,
    panes: [Pane; 3],
    /// What [`Pictures::render`] drew since the last [`Pictures::settle_frame`].
    drew: Mutex<Drew>,
    /// What the pictures held are of: [`Pictures::set_key`] drops them when it changes.
    key: u64,
    tx: mpsc::UnboundedSender<Done>,
    rx: mpsc::UnboundedReceiver<Done>,
}

impl Pictures {
    /// The engine for the terminal `picker` probed (none: text only) under `setting`.
    pub fn new(picker: Option<&Picker>, setting: VisualizerPictures) -> Pictures {
        let (tx, rx) = mpsc::unbounded_channel();
        let kitty = picker.filter(|picker| picker.protocol_type() == ProtocolType::Kitty);
        let cell = kitty.map_or(DEFAULT_CELL, |picker| {
            let font = picker.font_size();
            (u32::from(font.width).max(1), u32::from(font.height).max(1))
        });
        Pictures {
            wanted: kitty.is_some() && setting == VisualizerPictures::Auto,
            cell,
            is_tmux: kitty.is_some_and(Picker::tmux_detected),
            compress: kitty.is_some_and(|picker| {
                picker
                    .capabilities()
                    .contains(&Capability::KittyCompression)
            }),
            slow: 0,
            fallen_back: false,
            panes: Default::default(),
            drew: Mutex::new(Default::default()),
            key: 0,
            tx,
            rx,
        }
    }

    /// Whether the terminal is reached through tmux.
    pub fn tmux(&self) -> bool {
        self.is_tmux
    }

    /// The engine told it is (or is not) behind tmux.
    #[cfg(test)]
    pub fn in_tmux(mut self, on: bool) -> Pictures {
        self.is_tmux = on;
        self
    }

    /// The engine told whether the terminal inflates compressed transmissions.
    pub fn compressing(mut self, on: bool) -> Pictures {
        self.compress = on;
        self
    }

    /// Whether pictures are drawn: the kitty protocol, the setting `auto`, and not fallen back.
    pub fn enabled(&self) -> bool {
        self.wanted && !self.fallen_back
    }

    /// Whether `pane` should be given a new canvas at `now`: pictures are on, 33 ms (less a
    /// frame's jitter of 4 ms) have passed since its last and none is being encoded.
    pub fn due(&self, pane: PaneId, now: Instant) -> bool {
        let pane = &self.panes[pane.slot()];
        self.enabled()
            && !pane.in_flight
            && pane
                .last
                .is_none_or(|last| now.saturating_duration_since(last) + EARLY >= MIN_GAP)
    }

    /// The canvas size in pixels for a pane of `cells`: the cells at the font's pixel size, scaled
    /// down to fit 1024 by 512 with the aspect kept.
    pub fn px_for(&self, cells: Size) -> (u32, u32) {
        let w = (u32::from(cells.width) * self.cell.0).max(1) as f32;
        let h = (u32::from(cells.height) * self.cell.1).max(1) as f32;
        let scale = (MAX_PX.0 as f32 / w).min(MAX_PX.1 as f32 / h).min(1.0);
        (
            ((w * scale).round() as u32).max(1),
            ((h * scale).round() as u32).max(1),
        )
    }

    /// Encode `canvas` for `pane` off the loop, as a picture of `cells`; [`Pictures::fold`] takes
    /// it when it is done. Nothing happens while pictures are off or the pane's last encode runs.
    pub fn submit(&mut self, pane: PaneId, canvas: Canvas, cells: Size, now: Instant) {
        let slot = pane.slot();
        if !self.enabled() || self.panes[slot].in_flight {
            return;
        }
        self.panes[slot].in_flight = true;
        self.panes[slot].last = Some(now);
        let generation = self.panes[slot].generation;
        let (id, tmux, compress) = (ID_BASE + slot as u32, self.is_tmux, self.compress);
        let tx = self.tx.clone();
        tokio::task::spawn_blocking(move || {
            let picture = Picture::new(canvas, cells, id, tmux, compress);
            // The engine is gone when the loop has ended: nobody wants the picture.
            let _ = tx.send((slot, generation, picture));
        });
    }

    /// Take the encodes that have finished.
    pub fn fold(&mut self) {
        while let Ok(done) = self.rx.try_recv() {
            self.take(done);
        }
    }

    /// Wait until every encode in flight has finished and take them.
    #[cfg(test)]
    pub async fn settled(&mut self) {
        while self.panes.iter().any(|pane| pane.in_flight) {
            let Some(done) = self.rx.recv().await else {
                break;
            };
            self.take(done);
        }
    }

    fn take(&mut self, (slot, generation, picture): Done) {
        let pane = &mut self.panes[slot];
        pane.in_flight = false;
        if generation == pane.generation {
            pane.picture = Some(picture);
            pane.serial += 1;
        }
    }

    /// What the pictures held are of (a mode, say): a key that differs from the last drops every
    /// picture, held or still being encoded, so none of them is drawn for what it is not of.
    pub fn set_key(&mut self, key: u64) {
        if key != self.key {
            self.key = key;
            self.clear();
        }
    }

    /// The key the pictures held are of.
    pub fn key(&self) -> u64 {
        self.key
    }

    /// Drop every picture and forget the encodes in flight: nothing is drawn until pictures built
    /// afterwards land.
    pub fn clear(&mut self) {
        for pane in &mut self.panes {
            pane.picture = None;
            pane.generation += 1;
        }
    }

    /// The newest finished picture of `pane`; none once pictures are off.
    #[cfg(test)]
    pub fn picture(&self, pane: PaneId) -> Option<&Picture> {
        if !self.enabled() {
            return None;
        }
        self.panes[pane.slot()].picture.as_ref()
    }

    /// Draw `pane`'s newest picture into `area` of `buf`, and say whether it did. Nothing is drawn
    /// (the caller draws text) when pictures are off, there is no picture yet, or `area` is not
    /// the cells the picture was built for.
    ///
    /// The picture's transmission carries `c=<cols>,r=<rows>`: the kitty graphics protocol sizes
    /// a placement from the image pixels over the cell pixels unless `c` and `r` give the
    /// columns and rows it is displayed over ("Controlling displayed image layout"), and then
    /// the terminal scales the picture to those cells. A picture capped below the cells' pixels
    /// would otherwise cover only part of them.
    pub fn render(&self, pane: PaneId, area: Rect, buf: &mut Buffer) -> bool {
        if !self.ready(pane, area) {
            return false;
        }
        let slot = pane.slot();
        let Some(picture) = &self.panes[slot].picture else {
            return false;
        };
        picture.render(area, buf);
        self.drew.lock().unwrap_or_else(|e| e.into_inner())[slot] =
            Some((self.panes[slot].serial, area));
        true
    }

    /// Whether [`Pictures::render`] would draw `pane` into `area`: pictures are on and the
    /// pane's picture was built for exactly these cells.
    pub fn ready(&self, pane: PaneId, area: Rect) -> bool {
        self.enabled()
            && self.panes[pane.slot()]
                .picture
                .as_ref()
                .is_some_and(|picture| {
                    let cells = picture.cells();
                    area.width == cells.width && area.height == cells.height
                })
    }

    /// The frame drawn into `buf` is out: whether it carried a new picture's first transmission,
    /// which is what [`Pictures::flushed`] wants to know. A picture that was rendered but whose
    /// transmission is not in the frame (something drew over its first cell) can never be shown
    /// by later frames, since a picture is transmitted once, so it is dropped to be rebuilt.
    pub fn settle_frame(&mut self, buf: &Buffer) -> bool {
        let drew = std::mem::take(&mut *self.drew.lock().unwrap_or_else(|e| e.into_inner()));
        let mut carried = false;
        for (pane, drew) in self.panes.iter_mut().zip(drew) {
            let Some((serial, area)) = drew else { continue };
            if serial != pane.serial || serial <= pane.sent {
                continue;
            }
            let there = buf
                .cell((area.left(), area.top()))
                .is_some_and(|cell| cell.symbol().contains("a=T,U=1"));
            match there {
                true => {
                    pane.sent = serial;
                    carried = true;
                }
                false => pane.picture = None,
            }
        }
        carried
    }

    /// A frame flush took `took`, and `carried_picture` says whether it wrote a picture. Three
    /// flushes in a row that carried one and took over 40 ms each turn pictures off for good;
    /// a quick one that carried a picture restarts the count, one that carried none is not
    /// counted.
    pub fn flushed(&mut self, took: Duration, carried_picture: bool) {
        if !carried_picture {
            return;
        }
        if took > SLOW_FLUSH {
            self.slow += 1;
            if self.slow >= SLOW_LIMIT {
                self.fallen_back = true;
            }
        } else {
            self.slow = 0;
        }
    }

    /// Why pictures are off when they were turned off for being slow; none otherwise (the
    /// setting and the terminal are the user's own).
    pub fn why_off(&self) -> Option<&'static str> {
        self.fallen_back.then_some(SLOW_WHY)
    }
}
