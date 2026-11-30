// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer tab's drawing parts: the signal read from analysed frames, a braille canvas
//! and the colours a theme's preset gives them, then the text renderers and the picture
//! painters built on them.
//!
//! - [`signal`]: the frames folded into scope traces, spectrum columns, bars with held peaks
//!   and a waterfall history.
//! - [`dots`]: a canvas of braille dots.
//! - [`palette`]: the preset's colours as the visualizer uses them at every colour depth.
//! - [`paint`], [`raster`], [`kitty`] and [`pictures`]: the picture painters, the canvas they
//!   draw on, the kitty transmission and placeholders a canvas becomes, and the engine that
//!   encodes canvases into them.

pub mod dots;
pub mod palette;
pub mod paint {
    pub mod bars;
    pub mod meters;
    pub mod scope;
    pub mod studio;
    pub mod waterfall;
}
pub mod kitty;
pub mod pictures;
pub mod raster;
pub mod signal;
pub mod text {
    pub mod bars;
    pub mod meters;
    pub mod scope;
    pub mod studio;
    pub mod waterfall;
}

#[cfg(test)]
mod tests {
    mod dots;
    mod kitty;
    mod paint;
    mod paint_meters;
    mod palette;
    mod pictures;
    mod raster;
    mod signal;
    mod text_bars_waterfall;
    mod text_meters;
    mod text_scope_studio;
    mod text_waterfall;
}
