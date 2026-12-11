// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the tube stage should do to a sound, from the DSP crate's own stage run offline: the
//! oracle of `make host-e2e` (scripts/host-e2e/tube.py).
//!
//! `tube_expect <rate> <on 0|1> <offset_db> <settings.json> <in.f32> <out.f32>` reads the
//! settings as `svolder host tube --json` prints them (the `settings` object of the view, or the
//! whole view), builds a stage at `rate`, gives it those settings with the input offset the chain
//! held, runs the interleaved stereo little-endian float32 input through it in blocks of 480
//! frames and writes the result in the same format. It prints one JSON line:
//! `{"latency": <samples>, "frames": <n>, "ports": {<name>: <value>, ...}}`, the ports being the
//! control values the stage ran with. The run starts from a cold stage, so a stage that has
//! played for a while holds a little history the offline one does not; a comparison allows for it.

use std::mem::MaybeUninit;

use svolder_host::eq::TubeSettings;
use svolder_tube::params::Params;
use svolder_tube::ports::{CONTROL_INS, OFFSET, ON, control};
use svolder_tube::stage::Stage;

/// The frames per call of the stage, as a graph's quantum might hand them.
const BLOCK: usize = 480;

fn die(what: &str) -> ! {
    eprintln!("tube_expect: {what}");
    std::process::exit(2)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 6 {
        die("usage: tube_expect <rate> <on 0|1> <offset_db> <settings.json> <in.f32> <out.f32>");
    }
    let rate: u32 = args[0]
        .parse()
        .unwrap_or_else(|_| die("the rate is not a number"));
    let on = match args[1].as_str() {
        "0" => false,
        "1" => true,
        _ => die("on is 0 or 1"),
    };
    let offset: f32 = args[2]
        .parse()
        .unwrap_or_else(|_| die("the offset is not a number"));
    let text =
        std::fs::read_to_string(&args[3]).unwrap_or_else(|e| die(&format!("{}: {e}", args[3])));
    let json: serde_json::Value =
        serde_json::from_str(&text).unwrap_or_else(|e| die(&format!("settings: {e}")));
    let settings = json.get("settings").unwrap_or(&json).clone();
    let settings: TubeSettings =
        serde_json::from_value(settings).unwrap_or_else(|e| die(&format!("settings: {e}")));
    let bytes = std::fs::read(&args[4]).unwrap_or_else(|e| die(&format!("{}: {e}", args[4])));
    let samples: Vec<f32> = bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let frames = samples.len() / 2;
    let mut left: Vec<f32> = (0..frames).map(|i| samples[2 * i]).collect();
    let mut right: Vec<f32> = (0..frames).map(|i| samples[2 * i + 1]).collect();

    let mut slot = Box::new(MaybeUninit::<Stage>::uninit());
    if !Stage::init(&mut slot, rate) {
        die(&format!("rate {rate} refused"));
    }
    // SAFETY: `init` initialised the slot and said so.
    let stage = unsafe { slot.assume_init_mut() };
    let mut ports: [f32; CONTROL_INS] = settings.ports(on);
    ports[0] = if on { 1.0 } else { 0.0 }; // `on` is the first control port
    ports[OFFSET - ON] = offset;
    stage.set(&Params::from_ports(&ports));
    let mut at = 0;
    while at < frames {
        let end = (at + BLOCK).min(frames);
        stage.process(&mut left[at..end], &mut right[at..end]);
        at = end;
    }
    let mut out = Vec::with_capacity(frames * 8);
    for i in 0..frames {
        out.extend_from_slice(&left[i].to_le_bytes());
        out.extend_from_slice(&right[i].to_le_bytes());
    }
    std::fs::write(&args[5], out).unwrap_or_else(|e| die(&format!("{}: {e}", args[5])));
    let held: serde_json::Map<String, serde_json::Value> = (0..CONTROL_INS)
        .map(|i| {
            (
                control(i).name.to_string(),
                serde_json::json!(f64::from(ports[i])),
            )
        })
        .collect();
    let line = serde_json::json!({"latency": stage.latency(), "frames": frames, "ports": held});
    println!("{line}");
}
