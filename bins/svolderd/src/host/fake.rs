// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The fake host (`SVOLDER_HOST=fake`), for demos and checks: one player with a fixed track, a
//! route that follows a computer living in memory, and the bundled cover. [`FakeKnobs`] says what
//! it does on its own, from the environment.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use svolder_host::cover::Cover;
use svolder_host::eq::{EqControl, Keep, SpeakersStore};
use svolder_host::fake::{FakeChain, FakeMeters, FakeParams, FakePlayers, FakeSink};
use svolder_host::route::{ChainStages, Look, PlayerMatch, SinkFacts, StreamFacts, StreamSeen};
use svolder_host::sounding::StreamMeters;
use svolder_host::{
    AlsaFacts, ClockFacts, Dither, HwParams, HwState, Layout, NowPlaying, Players, Progress, Rates,
    RouteFacts, SetupFacts, Sink, SinkOffer, SinkState, Status, unix_ms,
};
use svolder_ipc::host::SCHIIT_VENDOR_ID;

#[cfg(test)]
use super::HostService;
use super::{Computer, Frames, Parts, Routes, fake_speakers, found, song, synthetic};
#[cfg(test)]
use crate::locks::locked;

/// The cover the fake player names; the fake cover source answers it with the bundled picture.
const FAKE_ART_URL: &str = "file:///svolder-fake/cover.png";

/// The node the fake route's sink and the fake capture are on.
const FAKE_SINK_NODE: &str = "alsa_output.usb-Schiit_Audio_Fake-00.analog-stereo";

/// The picture the fake player's cover is.
pub(super) const BUNDLED_COVER: &[u8] = include_bytes!("../../web/icon-192.png");

/// The cover of the fake player's second track, and the picture that is.
const FAKE_NEXT_ART_URL: &str = "file:///svolder-fake/cover-next.png";
const NEXT_COVER: &[u8] = include_bytes!("../../web/icon-512.png");

/// The title of the fake player's second track.
const NEXT_TITLE: &str = "Second Pressing";

/// The sample rate the fake route's sink and the fake player's stream run at: the one the fake
/// device reads, so the path on the fake DAC reads untouched.
pub(super) const FAKE_RATE_HZ: u32 = svolder_fake::SAMPLE_RATE_HZ;
/// The card number the fake sink's ALSA device reports (`hw:3` in the popup's `To DAC` line).
const FAKE_CARD: u32 = 3;

/// What the fake host does on its own, from the environment in fake mode.
#[derive(Debug, Clone)]
pub(crate) struct FakeKnobs {
    /// How long after it starts the fake player's art is dropped.
    pub(crate) cover_gone_after: Option<Duration>,
    /// How long after it starts the fake player quits.
    pub(crate) player_gone_after: Option<Duration>,
    /// A path: the fake player's art is dropped the moment a file appears there.
    pub(crate) cover_gone_file: Option<std::path::PathBuf>,
    /// A path: the fake player quits the moment a file appears there.
    pub(crate) player_gone_file: Option<std::path::PathBuf>,
    /// A path: the fake player moves to a second track, with a second cover, the moment a file
    /// appears there.
    pub(crate) cover_next_file: Option<std::path::PathBuf>,
    /// The display name of the fake device, which the fake route's sink is named for.
    pub(crate) display: String,
    /// Whether the fake route changes the signal in every way it can: a quieter player, a
    /// resample, a quieter sink with a narrower format and dither, the host EQ and other sounds
    /// mixing.
    pub(crate) route_changed: bool,
    /// Whether, with the player gone, the fake route still has its one stream playing: a sound
    /// with no MPRIS player behind it.
    pub(crate) route_no_mpris: bool,
    /// Whether the fake route's PipeWire config fails the rates, forced rate and filter lines of
    /// the config check.
    pub(crate) setup_fail: bool,
    /// Whether the fake host has no capture to give: it reports the capture unavailable.
    pub(crate) capture_off: bool,
    /// The fake track's title in place of the fixed one, for a card whose title is cut.
    pub(crate) title: Option<String>,
    /// The fake player is paused from the start, a silent browser tab runs, and a program that is
    /// no media player sounds: its stream's name as PipeWire has it, which ends in ` - ` and the
    /// program's name, mpv where it does not.
    pub(crate) sounding: Option<String>,
    /// The test song the fake player begins with, in place of the one track and its loop.
    pub(crate) song: Option<song::FakeSong>,
    /// How the fake computer EQ behaves.
    pub(crate) eq: FakeEq,
    /// The fake computer's volume at the start, in percent.
    pub(crate) computer_volume: u8,
}

/// How the fake computer EQ behaves.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum FakeEq {
    /// A chain that takes live changes.
    #[default]
    Live,
    /// A chain whose live changes never read back, so a drag is applied when it ends.
    Release,
    /// No `pw-cli` on this computer.
    Off,
}

impl Default for FakeKnobs {
    fn default() -> Self {
        FakeKnobs {
            cover_gone_after: None,
            player_gone_after: None,
            cover_gone_file: None,
            player_gone_file: None,
            cover_next_file: None,
            display: "Gungnir 2".to_string(),
            route_changed: false,
            route_no_mpris: false,
            setup_fail: false,
            capture_off: false,
            title: None,
            sounding: None,
            song: None,
            eq: FakeEq::Live,
            computer_volume: 42,
        }
    }
}

impl FakeKnobs {
    /// The knobs the environment sets.
    pub(crate) fn from_env() -> Self {
        Self::from_knobs(|name| std::env::var(name).ok())
    }

    /// The knobs `knob` answers by variable name: `SVOLDER_FAKE_COVER_GONE_AFTER_MS` and
    /// `SVOLDER_FAKE_PLAYER_GONE_AFTER_MS` in milliseconds (anything else is unset),
    /// `SVOLDER_FAKE_COVER_GONE_FILE`, `SVOLDER_FAKE_COVER_NEXT_FILE` and
    /// `SVOLDER_FAKE_PLAYER_GONE_FILE` as paths (unset when empty),
    /// `SVOLDER_FAKE_ROUTE=changed` for the route that alters the signal (`no-mpris` for the
    /// stream that plays on with the player gone),
    /// `SVOLDER_FAKE_CONFIG=fail` for a PipeWire config that fails the rates, forced rate and
    /// filter lines,
    /// `SVOLDER_FAKE_CAPTURE=off` for a host with no capture, `SVOLDER_FAKE_TITLE` for the
    /// fake track's title (unset when empty), `SVOLDER_FAKE_SOUNDING` for the name of the stream
    /// that sounds while the fake player is paused (unset when empty), `SVOLDER_FAKE_SONG` as
    /// `club` or `broken` for the test song to begin with (which has its own title),
    /// `SVOLDER_FAKE_HOST_EQ` as `release` for an EQ whose live changes never read back or `off`
    /// for a computer with no `pw-cli`, and the display name of the profile
    /// `SVOLDER_FAKE_PROFILE` names for the fake device.
    pub(crate) fn from_knobs(knob: impl Fn(&str) -> Option<String>) -> Self {
        let millis = |name: &str| {
            knob(name)
                .and_then(|ms| ms.trim().parse::<u64>().ok())
                .map(Duration::from_millis)
        };
        let path = |name: &str| {
            knob(name)
                .filter(|path| !path.is_empty())
                .map(std::path::PathBuf::from)
        };
        let mut knobs = FakeKnobs {
            cover_gone_after: millis("SVOLDER_FAKE_COVER_GONE_AFTER_MS"),
            player_gone_after: millis("SVOLDER_FAKE_PLAYER_GONE_AFTER_MS"),
            cover_gone_file: path("SVOLDER_FAKE_COVER_GONE_FILE"),
            player_gone_file: path("SVOLDER_FAKE_PLAYER_GONE_FILE"),
            cover_next_file: path("SVOLDER_FAKE_COVER_NEXT_FILE"),
            route_changed: knob("SVOLDER_FAKE_ROUTE")
                .is_some_and(|route| route.trim().eq_ignore_ascii_case("changed")),
            route_no_mpris: knob("SVOLDER_FAKE_ROUTE")
                .is_some_and(|route| route.trim().eq_ignore_ascii_case("no-mpris")),
            setup_fail: knob("SVOLDER_FAKE_CONFIG")
                .is_some_and(|setup| setup.trim().eq_ignore_ascii_case("fail")),
            capture_off: knob("SVOLDER_FAKE_CAPTURE")
                .is_some_and(|capture| capture.trim().eq_ignore_ascii_case("off")),
            title: knob("SVOLDER_FAKE_TITLE")
                .map(|title| title.trim().to_string())
                .filter(|title| !title.is_empty()),
            sounding: knob("SVOLDER_FAKE_SOUNDING").filter(|name| !name.trim().is_empty()),
            song: knob("SVOLDER_FAKE_SONG").and_then(|name| song::FakeSong::named(&name)),
            computer_volume: knob("SVOLDER_FAKE_COMPUTER_VOLUME")
                .and_then(|pct| pct.trim().parse::<u8>().ok())
                .map_or(42, |pct| pct.min(100)),
            eq: match knob("SVOLDER_FAKE_HOST_EQ")
                .map(|word| word.trim().to_ascii_lowercase())
                .as_deref()
            {
                Some("release") => FakeEq::Release,
                Some("off") => FakeEq::Off,
                _ => FakeEq::Live,
            },
            ..FakeKnobs::default()
        };
        if let Some(name) = knob("SVOLDER_FAKE_PROFILE")
            && let Ok(registry) = svolder_profiles::Registry::builtin()
            && let Some(profile) = registry.get(&name)
        {
            knobs.display = profile.display.clone();
        }
        knobs
    }
}

/// Returns once a file exists at `path`, looking again every 50 ms.
async fn wait_for_file(path: &std::path::Path) {
    while !path.exists() {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

impl Parts {
    /// The fake host: one fixed track playing from the moment it starts, which answers
    /// presses; the bundled cover; a route on a Schiit sink named for the fake device, at the
    /// player's own rate; synthetic music for a capture, unless `knobs` has none; and whatever
    /// `knobs` has it lose. Needs a tokio runtime for the knobs' timers.
    #[cfg(test)]
    pub(crate) fn fake(knobs: FakeKnobs) -> Parts {
        Parts::fake_with(knobs, None)
    }

    /// The fake host's parts, as `Parts::fake` lists them. The computer serves virtual speakers
    /// from `speakers`, the daemon's one store, when there is one, with two synthetic sets put in
    /// it (see `fake_speakers`).
    pub(crate) fn fake_with(knobs: FakeKnobs, speakers: Option<Arc<SpeakersStore>>) -> Parts {
        let players = match knobs.song {
            Some(song) => FakePlayers::new(Some(song.playing())).answering(),
            None => fake_players(knobs.title.as_deref()),
        };
        if let (Some(_), Some(now)) = (&knobs.sounding, players.now_playing()) {
            players.set(Some(NowPlaying {
                status: Status::Paused,
                ..now
            }));
        }
        let mut helpers = Vec::new();
        if knobs.song.is_some() {
            helpers.push(tokio::spawn(song::take_turns(players.clone())));
        }
        let drop_cover = {
            let players = players.clone();
            move || {
                if let Some(now) = players.now_playing() {
                    players.set(Some(NowPlaying {
                        art_url: None,
                        ..now
                    }));
                }
            }
        };
        if let Some(after) = knobs.cover_gone_after {
            let drop_cover = drop_cover.clone();
            helpers.push(tokio::spawn(async move {
                tokio::time::sleep(after).await;
                drop_cover();
            }));
        }
        if let Some(path) = knobs.cover_gone_file {
            helpers.push(tokio::spawn(async move {
                wait_for_file(&path).await;
                drop_cover();
            }));
        }
        if let Some(path) = knobs.cover_next_file {
            let players = players.clone();
            helpers.push(tokio::spawn(async move {
                wait_for_file(&path).await;
                if let Some(now) = players.now_playing() {
                    players.set(Some(NowPlaying {
                        title: NEXT_TITLE.to_string(),
                        art_url: Some(FAKE_NEXT_ART_URL.to_string()),
                        track_id: Some("/org/svolder/fake/track/2".to_string()),
                        ..now
                    }));
                }
            }));
        }
        if let Some(after) = knobs.player_gone_after {
            let players = players.clone();
            helpers.push(tokio::spawn(async move {
                tokio::time::sleep(after).await;
                players.set(None);
            }));
        }
        if let Some(path) = knobs.player_gone_file {
            let players = players.clone();
            helpers.push(tokio::spawn(async move {
                wait_for_file(&path).await;
                players.set(None);
            }));
        }
        let frames = match knobs.capture_off {
            true => Err("capture is switched off (SVOLDER_FAKE_CAPTURE=off)".to_string()),
            false => Ok(Frames {
                capture: Box::new(match knobs.song {
                    Some(_) => {
                        synthetic::SyntheticFrames::of_songs(song::Tape::new(players.clone()))
                    }
                    None => synthetic::SyntheticFrames::new(),
                }),
                sink: Arc::new(FakeSink::new(Some(SinkState {
                    volume: 1.0,
                    muted: false,
                    name: format!("Schiit {}", knobs.display),
                    target: Some(FAKE_SINK_NODE.to_string()),
                }))),
            }),
        };
        let computer = Arc::new(fake_computer(
            &knobs.display,
            knobs.eq,
            knobs.computer_volume,
            speakers,
        ));
        let connect = match knobs.song {
            Some(_) => found(Arc::new(song::SongPlayer(players))),
            None => found(Arc::new(players)),
        };
        Parts {
            connect,
            routes: Some(Arc::new(FakeRoute {
                display: knobs.display,
                changed: knobs.route_changed,
                no_mpris: knobs.route_no_mpris,
                setup_fail: knobs.setup_fail,
                computer: Some(Arc::clone(&computer)),
                sounding: knobs.sounding,
            })),
            covers: Arc::new(|url| {
                let bytes = match url {
                    FAKE_ART_URL => BUNDLED_COVER,
                    FAKE_NEXT_ART_URL => NEXT_COVER,
                    _ => song::FakeSong::cover(url)?,
                };
                Some(Cover {
                    bytes: bytes.to_vec(),
                    mime: "image/png",
                })
            }),
            helpers,
            frames,
            computer: Some(computer),
        }
    }
}

/// The fake computer: a sink at 42 % named for the fake device, and an EQ over a chain and a
/// `pw-cli` that live in memory and keep their points there.
pub(super) fn fake_computer(
    display: &str,
    eq: FakeEq,
    volume_pct: u8,
    speakers: Option<Arc<SpeakersStore>>,
) -> Computer {
    let fake_sink = FakeSink::new(Some(SinkState {
        volume: f32::from(volume_pct) / 100.0,
        muted: false,
        name: format!("Schiit {display}"),
        target: Some(FAKE_SINK_NODE.to_string()),
    }));
    let sink: Arc<dyn Sink> = Arc::new(fake_sink.clone());
    let controller = match eq {
        FakeEq::Off => Err("no pw-cli on this computer".to_string()),
        _ => {
            let params = FakeParams::new();
            params.holds(eq == FakeEq::Live);
            // A current chain, whose looks read the fake sink's volume: the loudness follows it
            // live.
            params.with_loudness_ports();
            params.level_from(&fake_sink);
            let control =
                EqControl::new(Arc::new(FakeChain::new()), Box::new(params), Keep::Memory);
            Ok(match speakers {
                Some(store) => {
                    fake_speakers::seed(&store);
                    control.with_speakers(store)
                }
                None => control,
            })
        }
    };
    Computer::new(Ok(sink), controller)
}

/// The fake players: one track playing from now, which answers presses. `title` replaces the
/// fixed title.
pub(super) fn fake_players(title: Option<&str>) -> FakePlayers {
    let started_ms = unix_ms();
    FakePlayers::new(Some(NowPlaying {
        title: title.unwrap_or("Test Pressing").to_string(),
        artist: "The Fakes".to_string(),
        album: "Demo Tape".to_string(),
        genre: vec!["Demo".to_string()],
        identity: "Fake Player".to_string(),
        status: Status::Playing,
        art_url: Some(FAKE_ART_URL.to_string()),
        track_id: Some("/org/svolder/fake/track/1".to_string()),
        length_us: Some(20 * 60 * 1_000_000),
        progress: Some(Progress {
            position_us: 0,
            rate_milli: 1000,
            read_at_ms: started_ms,
        }),
        pid: Some(std::process::id()),
    }))
    .answering()
}

/// The fake route: a Schiit sink named for the fake device, the player's stream at the same
/// rate and nothing else in the way, so the path reads untouched; or, when asked, a route that
/// alters the signal in every way: the player at 91 % and 44.1 kHz into a sink at 48 kHz and
/// 54 %, the host EQ on and two other sounds mixing. The fake computer's EQ is part of the route:
/// on with a curve that is not flat, or its crossfeed or virtual speakers on, it is in the path as
/// the real chain would be, naming the stages that play.
pub(super) struct FakeRoute {
    pub(super) display: String,
    /// Whether the route changes the signal (see [`FakeKnobs::route_changed`]).
    pub(super) changed: bool,
    /// Whether the stream plays on with the player gone (see [`FakeKnobs::route_no_mpris`]).
    pub(super) no_mpris: bool,
    /// Whether the PipeWire config fails three lines (see [`FakeKnobs::setup_fail`]).
    pub(super) setup_fail: bool,
    /// The fake computer, whose EQ the route follows.
    pub(super) computer: Option<Arc<Computer>>,
    /// What the stream of the program that sounds is named (see [`FakeKnobs::sounding`]).
    pub(super) sounding: Option<String>,
}

/// The serial of the fake silent tab's stream, and of the fake program's that sounds.
const FAKE_SILENT: u64 = 1;
const FAKE_SOUNDING: u64 = 2;

impl FakeRoute {
    /// The stages of the fake computer's chain that change the sound: the EQ with a curve that is
    /// not flat, the loudness while it cuts, the crossfeed and the virtual speakers; `None` while
    /// none does.
    fn chain_stages(&self) -> Option<ChainStages> {
        let eq = self.computer.as_ref()?.eq_view();
        let stages = ChainStages {
            eq: eq.on && eq.points.iter().any(|point| point.g != 0.0),
            ..ChainStages::of_view(&eq).unwrap_or_default()
        };
        (stages.eq || stages.loudness || stages.crossfeed || stages.speakers || stages.tube)
            .then_some(stages)
    }
}

impl FakeRoute {
    /// The config facts of the fake sink: a USB DAC on `hw:Audio` that takes every standard rate
    /// up to 384 kHz in 16, 24 and 32 bits, every rate allowed, no forced rate, no dither, no
    /// filter and two channels. `changed` adds triangular dither, and `setup_fail` allows two
    /// rates only, forces one and puts a filter in the sink.
    fn setup_facts(&self) -> SetupFacts {
        let stereo = Layout {
            channels: 2,
            positions: vec!["FL".to_string(), "FR".to_string()],
        };
        let standard = vec![
            44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800, 384_000,
        ];
        let clock = if self.setup_fail {
            ClockFacts {
                rate: Some(FAKE_RATE_HZ),
                allowed_rates: vec![48_000, 96_000],
                force_rate: Some(96_000),
            }
        } else {
            ClockFacts {
                rate: Some(FAKE_RATE_HZ),
                allowed_rates: standard,
                force_rate: None,
            }
        };
        SetupFacts {
            offer: Some(SinkOffer {
                formats: ["S32LE", "S24LE", "S16LE"].map(str::to_string).to_vec(),
                rates: Some(Rates::Range {
                    min: 44_100,
                    max: 384_000,
                }),
                layout: Some(stereo.clone()),
            }),
            forced_format: None,
            node_rates: Vec::new(),
            clock: Some(clock),
            sink_layout: Some(stereo.clone()),
            stream_layout: Some(stereo),
            dither: Some(Dither {
                method: if self.changed { "triangular" } else { "none" }.to_string(),
                noise: 0,
            }),
            sink_filter: Some(self.setup_fail),
            stream_filter: Some(false),
            alsa: Some(AlsaFacts {
                path: Some("hw:Audio".to_string()),
                card: Some(FAKE_CARD),
                // The card runs as the sink does (`changed` plays the sink at 16 bits), so the
                // `plug` line is not touched by it.
                hw: HwState::Open(HwParams {
                    format: if self.changed { "S16_LE" } else { "S32_LE" }.to_string(),
                    rate: FAKE_RATE_HZ,
                    channels: 2,
                }),
                ..AlsaFacts::default()
            }),
        }
    }
}

#[async_trait]
impl Routes for FakeRoute {
    fn stages_from_eq(&self) -> bool {
        false
    }

    async fn look(&self, player: Option<NowPlaying>, _stream: Option<u64>) -> Option<Look> {
        let streams = self.sounding.as_ref().map(|name| {
            let program = name
                .rsplit_once(" - ")
                .map_or("mpv", |(_, program)| program);
            vec![
                StreamSeen::playing(FAKE_SILENT, None, "Fake Browser", "A Silent Tab"),
                StreamSeen::playing(FAKE_SOUNDING, None, program, name),
            ]
        });
        Some(Look {
            facts: self.read(player).await?,
            streams: streams.unwrap_or_default(),
        })
    }

    fn meters(&self) -> Option<Box<dyn StreamMeters>> {
        let meters = FakeMeters::new();
        meters.sound(&[FAKE_SOUNDING]);
        Some(Box::new(meters))
    }

    async fn read(&self, player: Option<NowPlaying>) -> Option<RouteFacts> {
        let product = format!("Schiit {}", self.display);
        // The fake computer's own volume and mute are the sink's, as the real route reads them.
        let (volume_milli, muted) = match (&self.computer, self.changed) {
            (Some(computer), false) => match computer.read_volume().await {
                Some(volume) => (u32::from(volume.pct) * 10, volume.muted),
                None => (1000, false),
            },
            (_, true) => (540, false),
            _ => (1000, false),
        };
        let sink = SinkFacts {
            name: FAKE_SINK_NODE.to_string(),
            description: product.clone(),
            rate_hz: Some(FAKE_RATE_HZ),
            format: Some(if self.changed { "S16LE" } else { "S32LE" }.to_string()),
            volume_milli: Some(volume_milli),
            muted,
            usb_vendor_id: Some(SCHIIT_VENDOR_ID),
            usb_product: Some(product),
        };
        let stream = StreamFacts {
            rate_hz: Some(if self.changed { 44_100 } else { FAKE_RATE_HZ }),
            format: Some(if self.changed { "S32LE" } else { "S16LE" }.to_string()),
            volume_milli: Some(if self.changed { 910 } else { 1000 }),
            channels: Some(2),
            muted: false,
        };
        let stages = self.chain_stages();
        let playing = player.is_some();
        let lone = !playing && self.no_mpris;
        Some(RouteFacts {
            sink: Some(sink),
            player: (playing || lone).then_some(stream),
            player_match: match (playing, lone) {
                (true, _) => PlayerMatch::Pid,
                (_, true) => PlayerMatch::NoMpris,
                _ => PlayerMatch::NoPlayer,
            },
            others_mixing: if self.changed { 2 } else { 0 },
            host_eq: self.changed || stages.is_some(),
            stages: if self.changed {
                Some(ChainStages {
                    eq: true,
                    ..stages.unwrap_or_default()
                })
            } else {
                stages
            },
            setup: Some(self.setup_facts()),
        })
    }
}

#[cfg(test)]
impl HostService {
    /// [`HostService::run_with`] a computer whose EQ runs over `chain` and `params`, serving the
    /// virtual speakers from the store this service was given, as a real computer does.
    pub(crate) fn run_with_eq(
        &self,
        chain: impl svolder_host::eq::Chain + 'static,
        params: FakeParams,
    ) {
        let control = EqControl::new(Arc::new(chain), Box::new(params), Keep::Memory);
        let control = match locked(&self.speakers).clone() {
            Some(store) => control.with_speakers(store),
            None => control,
        };
        self.run_with(Parts {
            connect: found(Arc::new(fake_players(None))),
            routes: None,
            covers: Arc::new(|_| None),
            helpers: Vec::new(),
            frames: Err("no capture here".to_string()),
            computer: Some(Arc::new(Computer::new(
                Err("no sink here".to_string()),
                Ok(control),
            ))),
        });
    }
}
