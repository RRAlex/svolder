// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The analyser's frames of a piece of music read as samples, one JSON object a line in the shape
//! `scripts/web-checks/song-parts.mjs` reads: standard input is interleaved stereo, 32-bit
//! floats, little-endian, 48 kHz; standard output the frames. Nothing is played.
//!
//! `ffmpeg -v error -i <file> -f f32le -ar 48000 -ac 2 - | cargo run -q --release -p svolder-host --example song_frames > <song>.jsonl`

use std::io::{BufWriter, Read as _, Write as _};

use svolder_host::{Analyser, analysis::FRAME_RATE};

const RATE: u32 = 48_000;

fn main() -> std::io::Result<()> {
    let mut bytes = Vec::new();
    std::io::stdin().lock().read_to_end(&mut bytes)?;
    let samples: Vec<f32> = bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let mut out = BufWriter::new(std::io::stdout().lock());
    let mut analyser = Analyser::new(RATE);
    let hop = (RATE / FRAME_RATE) as usize * 2;
    for (n, block) in samples.chunks_exact(hop).enumerate() {
        for f in analyser.push(block) {
            let t = (n as u64 + 1) * 1_000 / u64::from(FRAME_RATE);
            let bpm = f.bpm.map_or_else(|| "null".to_owned(), |v| v.to_string());
            writeln!(
                out,
                r#"{{"t":{t},"l":{:?},"r":{:?},"lv":{:?},"beat":{},"bpm":{bpm},"phase":{}}}"#,
                f.left,
                f.right,
                f.levels,
                u8::from(f.beat),
                f.phase
            )?;
        }
    }
    out.flush()
}
