// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The meters: one small `pw-record` per running stream, which listens to that stream's own
//! output and tells how much of it was loud, never what it was.
//!
//! The played sound is not touched: the recorder is passive (it keeps no device awake), asks for
//! no rate, and links to the stream's monitor ports. [`pw_meter_args`] is the whole of what it is
//! run with. Its samples stay in memory for the 20 ms it takes to find their peak; nothing is
//! written, kept or sent.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::Read;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use async_trait::async_trait;
use tokio::sync::mpsc;
use tokio::sync::mpsc::error::TrySendError;

use super::LOUD;
use crate::capture::program_from_env;

/// The most streams listened to at once: with more than these running none is.
pub const METERS_MAX: usize = 8;

/// The rate a meter asks for, in Hz. The stream is resampled to it for the meter alone, in the
/// peak mode `stream.monitor` turns on, so a peak is not lost.
const RATE: u32 = 8_000;

/// The channels a meter asks for.
const CHANNELS: usize = 2;

/// The frames of one block, 20 ms: its peak is loud or it is not.
const BLOCK: usize = RATE as usize / 50;

/// How long one block is.
const BLOCK_LASTS: Duration = Duration::from_millis(20);

/// How many blocks go into one report.
const REPORT: u32 = 5;

/// How many reports wait for a reader before newer ones are dropped.
const QUEUE: usize = 64;

/// How many times a stream's meter that ends on its own is started in all.
const STARTS: u8 = 3;

/// What a meter heard in a tenth of a second.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Heard {
    /// The serial of the stream.
    pub serial: u64,
    /// How much of that time was loud.
    pub loud: Duration,
}

/// Meters on streams.
#[async_trait]
pub trait StreamMeters: Send {
    /// Listen to exactly the streams with these serials: a meter that runs goes on, one whose
    /// stream is not named ends.
    fn keep(&mut self, serials: &[u64]);

    /// The next report of a stream that is listened to. While none is, it never finishes, so it
    /// can sit in a `select!` arm, and a report not taken yet is kept for the next call.
    async fn next(&mut self) -> Heard;
}

/// Everything `pw-record` is run with to listen to the stream `serial`: raw stereo `f32` at
/// 8 kHz to standard output, from the stream's own monitor.
///
/// - `stream.monitor` reads the stream's output, before the sink, in peak mode.
/// - `node.passive` and `node.rate = 0` leave the device asleep and the graph at the player's
///   rate.
/// - `node.dont-fallback` and `node.dont-reconnect` end the recorder with its stream. Without
///   the first, PipeWire's session manager would link it to the default microphone.
/// - `state.restore-props` and `state.restore-target` off keep a recorder that was once muted or
///   moved in a mixer from coming back so.
pub fn pw_meter_args(serial: u64) -> Vec<String> {
    let rate = RATE.to_string();
    let channels = CHANNELS.to_string();
    let serial = serial.to_string();
    [
        "--raw",
        "--format",
        "f32",
        "--rate",
        &rate,
        "--channels",
        &channels,
        "-P",
        "{ stream.monitor = true node.passive = true node.rate = 0 node.dont-fallback = true \
         node.dont-reconnect = true state.restore-props = false state.restore-target = false \
         media.name = \"svolder level\" }",
        "--target",
        &serial,
        "-",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

/// Meters through `pw-record`, each read on a thread of its own. Dropping it ends them all.
#[derive(Debug)]
pub struct PwMeters {
    program: OsString,
    running: HashMap<u64, Meter>,
    /// How many times each stream's meter was started, while the stream is asked for.
    starts: HashMap<u64, u8>,
    reports: mpsc::Receiver<Heard>,
    sender: mpsc::Sender<Heard>,
}

/// One running `pw-record`, killed and reaped when dropped.
#[derive(Debug)]
struct Meter(Child);

impl Drop for Meter {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl PwMeters {
    /// Meters through the `pw-record` at `program` (a path, or a name looked up on `PATH`).
    /// Nothing runs until [`StreamMeters::keep`] names a stream.
    pub fn new(program: impl Into<OsString>) -> Self {
        let (sender, reports) = mpsc::channel(QUEUE);
        Self {
            program: program.into(),
            running: HashMap::new(),
            starts: HashMap::new(),
            reports,
            sender,
        }
    }

    /// Meters through the `pw-record` [`PW_RECORD_ENV`](crate::capture::PW_RECORD_ENV) names,
    /// else `pw-record` on `PATH`; `None` when host audio is off for this process.
    pub fn from_env() -> Option<Self> {
        program_from_env().map(Self::new)
    }

    /// Start the meter of the stream `serial`; `None` when `pw-record` or its reading thread
    /// cannot start.
    fn start(&self, serial: u64) -> Option<Meter> {
        let mut meter = Meter(
            Command::new(&self.program)
                .args(pw_meter_args(serial))
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()?,
        );
        let output = meter.0.stdout.take()?;
        let reports = self.sender.clone();
        // The thread ends when the output does: the meter was dropped, or its stream closed.
        std::thread::Builder::new()
            .name("svolder-meter".to_string())
            .spawn(move || read_levels(output, serial, &reports))
            .ok()?;
        Some(meter)
    }
}

#[async_trait]
impl StreamMeters for PwMeters {
    fn keep(&mut self, serials: &[u64]) {
        self.running.retain(|serial, meter| {
            serials.contains(serial) && matches!(meter.0.try_wait(), Ok(None))
        });
        self.starts.retain(|serial, _| serials.contains(serial));
        for &serial in serials {
            if self.running.contains_key(&serial) {
                continue;
            }
            let starts = self.starts.entry(serial).or_default();
            if *starts == STARTS {
                continue;
            }
            *starts += 1;
            if let Some(meter) = self.start(serial) {
                self.running.insert(serial, meter);
            }
        }
    }

    async fn next(&mut self) -> Heard {
        loop {
            // The channel never closes: `self` holds a sender.
            match self.reports.recv().await {
                Some(heard) if self.running.contains_key(&heard.serial) => return heard,
                Some(_) => {}
                None => return std::future::pending().await,
            }
        }
    }
}

/// Read `output` a block at a time and report each [`REPORT`] blocks how much of them was loud,
/// until the output ends or nobody reads the reports.
fn read_levels(mut output: impl Read, serial: u64, reports: &mpsc::Sender<Heard>) {
    let mut bytes = [0u8; BLOCK * CHANNELS * size_of::<f32>()];
    loop {
        let mut loud = 0;
        for _ in 0..REPORT {
            if output.read_exact(&mut bytes).is_err() {
                return;
            }
            loud += u32::from(is_loud(&bytes));
        }
        let heard = Heard {
            serial,
            loud: BLOCK_LASTS * loud,
        };
        if let Err(TrySendError::Closed(_)) = reports.try_send(heard) {
            return;
        }
    }
}

/// Whether a sample in `bytes`, `f32`s as the machine writes them, is at or above [`LOUD`]; one
/// that is not a number is silence.
fn is_loud(bytes: &[u8]) -> bool {
    let (samples, _) = bytes.as_chunks::<{ size_of::<f32>() }>();
    samples
        .iter()
        .any(|sample| f32::from_ne_bytes(*sample).abs() >= LOUD)
}

#[cfg(test)]
mod tests;
