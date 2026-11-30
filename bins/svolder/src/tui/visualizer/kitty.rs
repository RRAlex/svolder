// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The kitty graphics protocol picture of a canvas: one transmission of its pixels, and the
//! unicode placeholder cells that show it ("Unicode placeholders" in the kitty graphics
//! protocol spec). The transmission creates a virtual placement (`U=1`) of an image with a
//! fixed id and a fixed placement id; each placeholder cell names the image by its foreground
//! colour and diacritics, and the placement by its underline colour, and the terminal draws the
//! matching slice of the picture in it.

use std::io::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine as _;
use ratatui::buffer::{Buffer, CellDiffOption};
use ratatui::layout::{Rect, Size};
use ratatui::style::Color;

use super::raster::Canvas;

/// The character the protocol reserves for placeholder cells.
const PLACEHOLDER: char = '\u{10EEEE}';

/// The placement id of every picture (`p=`), also the placeholders' underline colour. A re-sent
/// picture's placement replaces the last one ("If you send two placements with the same image id
/// and placement id the second one will replace the first"), and the placeholders name it, so
/// the terminal draws the picture at the cells of its own transmission. Without one, a terminal
/// that keeps the placements of a re-sent image id gains a placement per picture and may show
/// the placeholders through any of them ("the terminal may choose any virtual placement").
const PLACEMENT_ID: u8 = 1;

/// The base64 characters of one chunk: the protocol allows at most 4096 bytes of payload in an
/// escape.
const CHUNK_CHARS: usize = 4096;

/// The raw bytes of one chunk: 3072 bytes are 4096 base64 characters.
const CHUNK_BYTES: usize = CHUNK_CHARS / 4 * 3;

/// The zlib level of a compressed payload. Level 2 is the first that is not zlib-ng's "quick"
/// deflate, whose streams Ghostty 1.3.0-dev crashes inflating; it is also smaller than level 1
/// and about as fast on these canvases.
const ZLIB_LEVEL: u32 = 2;

/// An opted-in cell width of one, so a placeholder cell and its diacritics are drawn as one
/// column wherever the terminal's width tables disagree.
const ONE_COLUMN: CellDiffOption =
    CellDiffOption::ForcedWidth(match std::num::NonZeroU16::new(1) {
        Some(one) => one,
        None => unreachable!(),
    });

/// A canvas as a kitty picture over `cells`: its transmission, written once into the first
/// placeholder cell that is drawn, and the placeholders.
pub struct Picture {
    cells: Size,
    /// The image id's low 24 bits, the placeholders' foreground colour.
    fg: Color,
    /// The image id's high byte, the third diacritic of a row's first cell.
    high: u8,
    transmit: String,
    /// Whether [`Picture::render`] has handed the transmission out.
    transmitted: AtomicBool,
}

impl Picture {
    /// The picture of `canvas` as image `id` shown over `cells`. With `compress` the pixels are
    /// zlib-deflated (`o=z`), which only a terminal that answered the compression probe takes.
    /// `tmux` wraps every escape for tmux's passthrough.
    pub fn new(canvas: Canvas, cells: Size, id: u32, tmux: bool, compress: bool) -> Picture {
        let image = canvas.into_image().into_rgba8();
        let (w, h) = image.dimensions();
        let [high, r, g, b] = id.to_be_bytes();
        Picture {
            cells,
            fg: Color::Rgb(r, g, b),
            high,
            transmit: transmission(image.as_raw(), (w, h), cells, id, tmux, compress),
            transmitted: AtomicBool::new(false),
        }
    }

    /// The cells the picture is shown over.
    pub fn cells(&self) -> Size {
        self.cells
    }

    /// Draw the placeholders into `area` of `buf`, no more than the picture's cells. The first
    /// call also puts the transmission into the first cell's symbol; later calls leave it out,
    /// since the terminal keeps the image.
    pub fn render(&self, area: Rect, buf: &mut Buffer) {
        // A position past the end of the diacritic table cannot be written.
        let max = DIACRITICS.len() as u16;
        let width = area.width.min(self.cells.width).min(max);
        let height = area.height.min(self.cells.height).min(max);
        let mut transmit =
            (!self.transmitted.swap(true, Ordering::SeqCst)).then_some(self.transmit.as_str());
        let mut symbol = String::new();
        for y in 0..height {
            for x in 0..width {
                let Some(cell) = buf.cell_mut((area.left() + x, area.top() + y)) else {
                    continue;
                };
                symbol.clear();
                if let Some(sent) = transmit.take() {
                    symbol.push_str(sent);
                }
                symbol.push(PLACEHOLDER);
                // The first cell of a row names its row, column 0 and the id's high byte; the
                // cells after it continue the row and column count by themselves.
                if x == 0 {
                    symbol.push(diacritic(y));
                    symbol.push(diacritic(0));
                    symbol.push(diacritic(u16::from(self.high)));
                }
                cell.set_symbol(&symbol)
                    .set_fg(self.fg)
                    .set_diff_option(ONE_COLUMN);
                cell.underline_color = Color::Rgb(0, 0, PLACEMENT_ID);
            }
        }
    }
}

fn diacritic(n: u16) -> char {
    char::from_u32(DIACRITICS[usize::from(n)]).expect("a table of scalar values")
}

/// The escapes that transmit `rgba` (`w` by `h` pixels) as image `id` with the virtual placement
/// [`PLACEMENT_ID`] over `cells`, in chunks of at most 4096 payload bytes.
fn transmission(
    rgba: &[u8],
    (w, h): (u32, u32),
    cells: Size,
    id: u32,
    tmux: bool,
    compress: bool,
) -> String {
    let deflated;
    let bytes = if compress {
        deflated = zlib(rgba);
        &deflated[..]
    } else {
        rgba
    };
    // Inside tmux every escape goes in a passthrough sequence with its ESC bytes doubled.
    let (start, esc, end) = match tmux {
        false => ("", "\x1b", ""),
        true => ("\x1bPtmux;", "\x1b\x1b", "\x1b\\"),
    };
    let more = |i: usize| u8::from((i + 1) * CHUNK_BYTES < bytes.len());
    let count = bytes.len().div_ceil(CHUNK_BYTES).max(1);
    let mut out = String::with_capacity(count * (CHUNK_CHARS + 64));
    for (i, chunk) in bytes.chunks(CHUNK_BYTES).enumerate() {
        out.push_str(start);
        out.push_str(esc);
        out.push_str("_G");
        if i == 0 {
            // The pixel size is the uncompressed image's: the terminal sizes its buffer from it.
            let (cols, rows) = (cells.width, cells.height);
            let z = if compress { ",o=z" } else { "" };
            out.push_str(&format!(
                "a=T,U=1,i={id},p={PLACEMENT_ID},c={cols},r={rows},f=32,t=d,s={w},v={h},q=2{z},"
            ));
        } else {
            out.push_str("q=2,");
        }
        out.push_str(&format!("m={};", more(i)));
        base64::engine::general_purpose::STANDARD.encode_string(chunk, &mut out);
        out.push_str(esc);
        out.push('\\');
        out.push_str(end);
    }
    out
}

/// `raw` as the RFC 1950 zlib stream `o=z` means.
fn zlib(raw: &[u8]) -> Vec<u8> {
    let mut encoder =
        flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(ZLIB_LEVEL));
    // Writing into a `Vec` cannot fail, and neither can finishing one.
    encoder
        .write_all(raw)
        .expect("zlib encoder writing into a Vec");
    encoder.finish().expect("zlib encoder writing into a Vec")
}

/// The combining characters that number rows, columns and an id's high byte, in order: the
/// kitty graphics protocol spec's `rowcolumn-diacritics.txt` (derived from Unicode 6.0.0),
/// referenced from its "Unicode placeholders" section.
const DIACRITICS: [u32; 297] = [
    0x0305, 0x030D, 0x030E, 0x0310, 0x0312, 0x033D, 0x033E, 0x033F, 0x0346, 0x034A, 0x034B, 0x034C,
    0x0350, 0x0351, 0x0352, 0x0357, 0x035B, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
    0x036A, 0x036B, 0x036C, 0x036D, 0x036E, 0x036F, 0x0483, 0x0484, 0x0485, 0x0486, 0x0487, 0x0592,
    0x0593, 0x0594, 0x0595, 0x0597, 0x0598, 0x0599, 0x059C, 0x059D, 0x059E, 0x059F, 0x05A0, 0x05A1,
    0x05A8, 0x05A9, 0x05AB, 0x05AC, 0x05AF, 0x05C4, 0x0610, 0x0611, 0x0612, 0x0613, 0x0614, 0x0615,
    0x0616, 0x0617, 0x0657, 0x0658, 0x0659, 0x065A, 0x065B, 0x065D, 0x065E, 0x06D6, 0x06D7, 0x06D8,
    0x06D9, 0x06DA, 0x06DB, 0x06DC, 0x06DF, 0x06E0, 0x06E1, 0x06E2, 0x06E4, 0x06E7, 0x06E8, 0x06EB,
    0x06EC, 0x0730, 0x0732, 0x0733, 0x0735, 0x0736, 0x073A, 0x073D, 0x073F, 0x0740, 0x0741, 0x0743,
    0x0745, 0x0747, 0x0749, 0x074A, 0x07EB, 0x07EC, 0x07ED, 0x07EE, 0x07EF, 0x07F0, 0x07F1, 0x07F3,
    0x0816, 0x0817, 0x0818, 0x0819, 0x081B, 0x081C, 0x081D, 0x081E, 0x081F, 0x0820, 0x0821, 0x0822,
    0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082A, 0x082B, 0x082C, 0x082D, 0x0951, 0x0953, 0x0954,
    0x0F82, 0x0F83, 0x0F86, 0x0F87, 0x135D, 0x135E, 0x135F, 0x17DD, 0x193A, 0x1A17, 0x1A75, 0x1A76,
    0x1A77, 0x1A78, 0x1A79, 0x1A7A, 0x1A7B, 0x1A7C, 0x1B6B, 0x1B6D, 0x1B6E, 0x1B6F, 0x1B70, 0x1B71,
    0x1B72, 0x1B73, 0x1CD0, 0x1CD1, 0x1CD2, 0x1CDA, 0x1CDB, 0x1CE0, 0x1DC0, 0x1DC1, 0x1DC3, 0x1DC4,
    0x1DC5, 0x1DC6, 0x1DC7, 0x1DC8, 0x1DC9, 0x1DCB, 0x1DCC, 0x1DD1, 0x1DD2, 0x1DD3, 0x1DD4, 0x1DD5,
    0x1DD6, 0x1DD7, 0x1DD8, 0x1DD9, 0x1DDA, 0x1DDB, 0x1DDC, 0x1DDD, 0x1DDE, 0x1DDF, 0x1DE0, 0x1DE1,
    0x1DE2, 0x1DE3, 0x1DE4, 0x1DE5, 0x1DE6, 0x1DFE, 0x20D0, 0x20D1, 0x20D4, 0x20D5, 0x20D6, 0x20D7,
    0x20DB, 0x20DC, 0x20E1, 0x20E7, 0x20E9, 0x20F0, 0x2CEF, 0x2CF0, 0x2CF1, 0x2DE0, 0x2DE1, 0x2DE2,
    0x2DE3, 0x2DE4, 0x2DE5, 0x2DE6, 0x2DE7, 0x2DE8, 0x2DE9, 0x2DEA, 0x2DEB, 0x2DEC, 0x2DED, 0x2DEE,
    0x2DEF, 0x2DF0, 0x2DF1, 0x2DF2, 0x2DF3, 0x2DF4, 0x2DF5, 0x2DF6, 0x2DF7, 0x2DF8, 0x2DF9, 0x2DFA,
    0x2DFB, 0x2DFC, 0x2DFD, 0x2DFE, 0x2DFF, 0xA66F, 0xA67C, 0xA67D, 0xA6F0, 0xA6F1, 0xA8E0, 0xA8E1,
    0xA8E2, 0xA8E3, 0xA8E4, 0xA8E5, 0xA8E6, 0xA8E7, 0xA8E8, 0xA8E9, 0xA8EA, 0xA8EB, 0xA8EC, 0xA8ED,
    0xA8EE, 0xA8EF, 0xA8F0, 0xA8F1, 0xAAB0, 0xAAB2, 0xAAB3, 0xAAB7, 0xAAB8, 0xAABE, 0xAABF, 0xAAC1,
    0xFE20, 0xFE21, 0xFE22, 0xFE23, 0xFE24, 0xFE25, 0xFE26, 0x10A0F, 0x10A38, 0x1D185, 0x1D186,
    0x1D187, 0x1D188, 0x1D189, 0x1D1AA, 0x1D1AB, 0x1D1AC, 0x1D1AD, 0x1D242, 0x1D243, 0x1D244,
];
