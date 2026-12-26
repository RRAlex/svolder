// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The six stills: each a device screen of the world, settled for two seconds with the
//! animation layer's arrivals played out, then taken as the frame the last turn drew.
//!
//! - [`record`]: the Particles intro as a first launch plays it, recorded frame by frame.

use std::time::{Duration, Instant};

use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::buffer::Buffer;
use ratatui::style::{Color, Modifier};
use svolder_ipc::VisualizerMode;
use svolder_profiles::tone::apo::Correction;

use crate::tui::app::{App, Screen, Space, Stage};
use crate::tui::render::FrameAreas;
use crate::tui::run::drawn_turn;
use crate::tui::screenshots::raster::{Palette, ink, mix};
use crate::tui::screenshots::world::{
    ANIMATION_SIGNAL_AT, START_VOLUME_DB, STILL_SIGNAL_AT, STILL_VOLUME_DB, World, aegir2, block,
    feed_host_history, feed_meter, feed_meter_history, gungnir, on_usb_with_path, rise, runtime,
    set_volume, vis_frame,
};
use svolder_host::eq::ChainLevels;

mod record;

/// The terminal the animation and the mascot are drawn on, in columns and rows: tall enough for the
/// VU rows of the device screen.
pub(in crate::tui::screenshots) const SIZE: (u16, u16) = (120, 45);

/// The time between two frames of a picture: about 30 frames a second.
const FRAME: Duration = Duration::from_millis(33);

/// How many turns a still settles for: two seconds, past every arrival and lap.
const SETTLE_TURNS: u32 = 61;

/// How long before [`STILL_SIGNAL_AT`] the settling turns start reading the signal.
const LEAD: Duration = Duration::from_secs(2);

/// Every how many turns the amp's meters report: every 100 ms.
const METER_TURNS: u32 = 3;

/// A picture of the README.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::tui::screenshots) enum Still {
    /// The Gungnir 2's device screen.
    Dac,
    /// The Aegir 2's device screen.
    Amp,
    /// The Gungnir 2's tone-control screen.
    Tone,
    /// The computer side of the tone screen: the stages strip with the EQ's panel open.
    Computer,
    /// The Aegir 2's telemetry screen.
    Telemetry,
    /// The Devices screen.
    Devices,
    /// The Visualizer screen in Studio, drawn as text.
    VisualizerStudio,
    /// The Visualizer screen in Meters, drawn as text.
    VisualizerMeters,
}

impl Still {
    /// Every still, in the order the README shows them.
    pub(in crate::tui::screenshots) const ALL: [Still; 8] = [
        Still::Dac,
        Still::Amp,
        Still::Tone,
        Still::Computer,
        Still::Telemetry,
        Still::Devices,
        Still::VisualizerStudio,
        Still::VisualizerMeters,
    ];

    /// The terminal the still is drawn on: the device screen of the Gungnir 2 is tall enough for
    /// its VU rows, the others keep the shorter terminal their screens fill.
    pub(in crate::tui::screenshots) fn size(self) -> (u16, u16) {
        match self {
            Still::Dac => SIZE,
            _ => (SIZE.0, 40),
        }
    }

    /// The name its files and the guard's messages carry.
    pub(in crate::tui::screenshots) fn name(self) -> &'static str {
        match self {
            Still::Dac => "dac",
            Still::Amp => "amp",
            Still::Tone => "tone",
            Still::Computer => "computer",
            Still::Telemetry => "telemetry",
            Still::Devices => "devices",
            Still::VisualizerStudio => "visualizer-studio",
            Still::VisualizerMeters => "visualizer-meters",
        }
    }

    /// The Visualizer mode the still shows, for the stills of that screen.
    fn mode(self) -> Option<VisualizerMode> {
        match self {
            Still::VisualizerStudio => Some(VisualizerMode::Studio),
            Still::VisualizerMeters => Some(VisualizerMode::Meters),
            _ => None,
        }
    }

    /// Whether the still is of the amp.
    fn on_the_amp(self) -> bool {
        matches!(self, Still::Amp | Still::Telemetry)
    }

    /// The screen the still shows.
    fn screen(self) -> Screen {
        match self {
            Still::Dac | Still::Amp => Screen::Device,
            Still::Tone | Still::Computer => Screen::Tone,
            Still::Telemetry => Screen::Telemetry,
            Still::Devices => Screen::Devices,
            Still::VisualizerStudio | Still::VisualizerMeters => Screen::Visualizer,
        }
    }
}

/// A taken still: the frame, where the frame drew its parts, and what the picture needs to be
/// judged by.
pub(in crate::tui::screenshots) struct Shot {
    /// The last turn's frame.
    pub buffer: Buffer,
    /// Where that frame drew its parts.
    pub areas: FrameAreas,
    /// Whether the animation layer has nothing left running.
    pub at_rest: bool,
    /// The volume step where the tone curve starts to clip, if it boosts.
    pub clip_step: Option<i64>,
}

/// The `still` of a world whose DAC wears `correction`.
pub(in crate::tui::screenshots) fn still(correction: &Correction, still: Still) -> Shot {
    still_with(correction, still, |_| {})
}

/// The `still`, with `tweak` applied to the app after it is built and before it settles.
pub(in crate::tui::screenshots) fn still_with(
    correction: &Correction,
    still: Still,
    tweak: impl FnOnce(&mut App),
) -> Shot {
    still_sized(correction, still, still.size(), tweak)
}

/// [`still_with`] on a terminal `size` columns by rows.
pub(in crate::tui::screenshots) fn still_sized(
    correction: &Correction,
    still: Still,
    size: (u16, u16),
    tweak: impl FnOnce(&mut App),
) -> Shot {
    runtime().block_on(async {
        let world = World::new(correction.clone());
        let t0 = world.base;
        let signal_start = STILL_SIGNAL_AT - LEAD;
        let mut app = if still.on_the_amp() {
            let mut app = aegir2(&world, t0).await;
            feed_meter_history(&mut app, signal_start, t0);
            app
        } else {
            let mut app = gungnir(&world, t0, STILL_VOLUME_DB).await;
            // The README's first still shows the computer's path to the DAC.
            if still == Still::Dac {
                on_usb_with_path(&mut app, t0);
            }
            app
        };
        feed_host_history(&mut app, signal_start, t0);
        if still == Still::Computer {
            let mut eq = crate::tui::test_support::computer_eq_stages(Space::Speakers);
            // The tube stage plays, as a loaded chain says it: its 4.5 dB reserve is in the levels.
            eq.tube.on = true;
            eq.tube.loaded = true;
            eq.tube.reserve_db = 4.5;
            // the parts add up: EQ -7.8, Space -7.0 and the tube's -4.5 are -19.3 in all
            eq.levels = Some(ChainLevels::of(true, -7.8, -7.0, -19.3, false).with_tube(-4.5));
            app.host.computer.eq = Some(eq);
            app.key(KeyEvent::from(KeyCode::Char('C')));
        }
        app.show(still.screen());
        if still == Still::Computer {
            app.enter_stage(Stage::Eq);
        }
        if let Some(mode) = still.mode() {
            app.tui.visualizer_mode = mode;
            warm_visualizer(&mut app, t0);
        }
        tweak(&mut app);

        let World { mut look, .. } = world;
        let mut terminal = Terminal::new(TestBackend::new(size.0, size.1)).expect("a terminal");
        let mut last = None;
        for n in 0..SETTLE_TURNS {
            let now = t0 + FRAME * n;
            let t = still_signal_at(n);
            app.tick(now);
            match still.mode() {
                Some(_) => app.heard_vis_frame(&vis_frame(t, n), true, now),
                None => app.heard_block(&block(t), now),
            }
            if still.on_the_amp() && n % METER_TURNS == 0 {
                feed_meter(&mut app, t, now);
            }
            let since = if n == 0 { Duration::ZERO } else { FRAME };
            last = Some(drawn_turn(&mut terminal, &mut app, &mut look, now, since));
        }
        let (buffer, areas) = last.expect("a turn was drawn");
        Shot {
            buffer,
            areas,
            at_rest: !look.effects.active(),
            clip_step: app.clip_step(),
        }
    })
}

/// How many frames a Visualizer still hears before it settles: three seconds, which the
/// short-term loudness and the bars' held peaks need.
const WARM_FRAMES: u32 = 90;

/// Let the Visualizer screen of `app` hear [`WARM_FRAMES`] frames of the seeded signal that end
/// where the settling turns begin, so its readout has what it averages over.
fn warm_visualizer(app: &mut App, t0: Instant) {
    for k in (1..=WARM_FRAMES).rev() {
        let at = t0 - FRAME * k;
        let t = still_signal_at(0) - FRAME * k;
        app.tick(at);
        app.heard_vis_frame(&vis_frame(t, WARM_FRAMES - k), true, at);
    }
}

/// The animation's random seed: the Particles intro's scatter and its exit are drawn from it.
const SEED: u64 = 0x5EED_0A11;

/// How long after the loop's first frame the volume steps.
const VOLUME_AFTER: Duration = Duration::from_millis(1700);

/// How long after the loop's first frame the key to the Tone screen is pressed.
const KEY_AFTER: Duration = Duration::from_millis(3000);

/// How long after the loop's first frame one band rises.
const GAIN_AFTER: Duration = Duration::from_millis(4000);

/// How long after the loop's first frame the key to the Visualizer screen is pressed.
const VISUALIZER_AFTER: Duration = Duration::from_millis(5800);

/// How long after the loop's first frame the Visualizer screen holds before the fade starts.
const VISUALIZER_UNTIL: Duration = Duration::from_millis(7800);

/// How long the fade to the ground colour lasts.
const FADE: Duration = Duration::from_millis(600);

/// How long the intro plays: the loop's clock and the signal's start after it.
const INTRO: Duration = Duration::from_millis(3600);

/// How many turns the animation's loop runs: up to the end of the Visualizer screen, and the fade.
fn animation_turns() -> u32 {
    (VISUALIZER_UNTIL + FADE).div_duration_f64(FRAME).ceil() as u32
}

/// The instant of the signal a still reads on settle turn `n`, `LEAD` before the still's own.
fn still_signal_at(n: u32) -> Duration {
    STILL_SIGNAL_AT - LEAD + FRAME * n
}

/// Every instant at which a still reads the seeded signal for its levels: the animation's
/// frames and the stills' settle turns.
pub(in crate::tui::screenshots) fn signal_instants() -> impl Iterator<Item = Duration> {
    let animation = (0..animation_turns()).map(|n| ANIMATION_SIGNAL_AT + INTRO + FRAME * n);
    let stills = (0..SETTLE_TURNS).map(still_signal_at);
    animation.chain(stills)
}

/// The animation: the Particles intro, then the loop's frames, and where its moments fall.
///
/// Frame indexes count from the first intro frame.
pub(in crate::tui::screenshots) struct Animation {
    /// Every frame, intro first.
    pub frames: Vec<Buffer>,
    /// The index of the loop's first frame, the first after the intro.
    pub loop_start: usize,
    /// The first frame that shows the new volume.
    pub volume_frame: usize,
    /// The frame drawn right after the key to the Tone screen.
    pub key_frame: usize,
    /// The first frame that shows the raised band.
    pub gain_frame: usize,
    /// The frame drawn right after the key to the Visualizer screen.
    pub visualizer_frame: usize,
    /// The first frame of the fade to the ground colour.
    pub fade_start: usize,
    /// How many frames painted a toast.
    pub toasts: usize,
}

/// The animation of a world whose DAC wears `correction`.
pub(in crate::tui::screenshots) fn animation(correction: &Correction) -> Animation {
    runtime().block_on(async {
        let world = World::new(correction.clone());
        let base = world.base;
        let (mut frames, exit) = record::intro(&world.look, SEED).await;
        let loop_start = frames.len();
        let mut app = gungnir(&world, base, START_VOLUME_DB).await;
        app.tui.visualizer_mode = VisualizerMode::Studio;
        let signal_at = ANIMATION_SIGNAL_AT + INTRO;
        feed_host_history(&mut app, signal_at, base);
        let World { mut look, .. } = world;
        look.effects.hand_over(exit);

        let loop_turns = animation_turns();
        let fade_turns = (0..loop_turns)
            .filter(|&n| FRAME * n >= VISUALIZER_UNTIL)
            .count();
        let mut terminal = Terminal::new(TestBackend::new(SIZE.0, SIZE.1)).expect("a terminal");
        let mut volume_frame = None;
        let mut key_frame = None;
        let mut gain_frame = None;
        let mut visualizer_frame = None;
        let mut fade_start = None;
        let mut toasts = 0;
        for n in 0..loop_turns {
            let since_start = FRAME * n;
            let now = base + since_start;
            app.tick(now);
            // The Visualizer's frames come from the Tone screen on, which shows no levels: when the
            // Visualizer opens, its readout has the seconds it averages over.
            if since_start >= KEY_AFTER {
                app.heard_vis_frame(&vis_frame(signal_at + since_start, n), true, now);
            } else {
                app.heard_block(&block(signal_at + since_start), now);
            }
            if volume_frame.is_none() && since_start >= VOLUME_AFTER {
                set_volume(&mut app, STILL_VOLUME_DB, now);
                volume_frame = Some(loop_start + n as usize);
            }
            if key_frame.is_none() && since_start >= KEY_AFTER {
                look.effects.on_key(now);
                let intents = app.key(KeyEvent::new(KeyCode::Char('e'), KeyModifiers::NONE));
                assert!(intents.is_empty(), "the key asks the device for nothing");
                key_frame = Some(loop_start + n as usize);
            }
            if gain_frame.is_none() && since_start >= GAIN_AFTER {
                rise(&mut app, 3.0, now);
                gain_frame = Some(loop_start + n as usize);
            }
            if visualizer_frame.is_none() && since_start >= VISUALIZER_AFTER {
                look.effects.on_key(now);
                let intents = app.key(KeyEvent::new(KeyCode::Char('v'), KeyModifiers::NONE));
                assert!(intents.is_empty(), "the key asks the device for nothing");
                visualizer_frame = Some(loop_start + n as usize);
            }
            let since = if n == 0 { Duration::ZERO } else { FRAME };
            let (buffer, areas) = drawn_turn(&mut terminal, &mut app, &mut look, now, since);
            toasts += usize::from(areas.toast.is_some());
            if since_start < VISUALIZER_UNTIL {
                frames.push(buffer);
                continue;
            }
            let first = *fade_start.get_or_insert(frames.len());
            let k = frames.len() - first;
            let alpha = (k + 1) as f32 / fade_turns as f32;
            let palette = Palette::of(&look.theme);
            frames.push(faded(&buffer, alpha, &palette).unwrap_or_else(|why| panic!("{why}")));
        }
        Animation {
            frames,
            loop_start,
            volume_frame: volume_frame.expect("the volume stepped"),
            key_frame: key_frame.expect("the key was pressed"),
            gain_frame: gain_frame.expect("a band rose"),
            visualizer_frame: visualizer_frame.expect("the Visualizer opened"),
            fade_start: fade_start.expect("the fade started"),
            toasts,
        }
    })
}

/// `buffer` with every cell drawn `alpha` of the way to the ground colour: 0 leaves it as it
/// is, 1 makes it bare ground. Dim and reversed are applied to the colours, so what is left of
/// the modifier is bold.
pub(in crate::tui::screenshots) fn faded(
    buffer: &Buffer,
    alpha: f32,
    palette: &Palette,
) -> Result<Buffer, String> {
    let mut out = buffer.clone();
    for (cell, source) in out.content.iter_mut().zip(buffer.content()) {
        let inked = ink(source, palette)?;
        let (fr, fg, fb) = mix(inked.fg, palette.ground, alpha);
        let (br, bg, bb) = mix(inked.bg, palette.ground, alpha);
        cell.fg = Color::Rgb(fr, fg, fb);
        cell.bg = Color::Rgb(br, bg, bb);
        cell.modifier = if inked.bold {
            Modifier::BOLD
        } else {
            Modifier::empty()
        };
    }
    Ok(out)
}
