// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage as the computer chain holds it: its settings, the operations that change them,
//! how it reads from `host-eq.toml`, and the plugin file the chain's node loads.
//!
//! The sound is the `svolder-tube` crate; this is the part of it the host owns. One
//! [`TubeSettings`] holds the voicing and, for each voicing, its own knobs, so a voicing keeps what
//! the user tuned when another is played in between. The load and the imperfections are shared.
//!
//! The state file keeps the settings as a `[tube]` table (the voicing by its port number, then
//! `[tube.load]`, `[tube.imperfections]` and one table of knobs for each voicing: `otl`, `hybrid`,
//! `set`, `push_pull`). A table or a value that is not there is the stock one; a number is read
//! as an integer or a float, and a value of any other kind is as one out of range. A voicing's
//! knobs that are not numbers in the plugin's ranges (and a `zout` outside its voicing's), the
//! load or the imperfections that are not, and a voicing that is not 0 to 3, are replaced by
//! their stock values with a warning ([`TubeSettings::repaired`]); nothing unusable reaches the
//! plugin.
//!
//! The plugin is written to `$XDG_STATE_HOME/svolder/plugins/svolder-tube-<hash>.so`
//! ([`deliver`]); the name carries the hash of the bytes, so a chain that runs keeps its own file
//! when a newer one is written ([`sweep`] removes the others once the new chain is up).
//! `SVOLDER_TUBE_PLUGIN=<absolute path>` names a file to use in place of the embedded bytes.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use svolder_tube::params::{Imperfections, Load, Params, Tuning, Voicing, VoicingKnobs};
use svolder_tube::ports::{self, CONTROL_INS, PortSpec};
use svolder_tube::presets;

pub use svolder_tube::presets::Preset as TubePreset;
// The voicing type, the port table and the tube types, for the surfaces that name
// them
pub use svolder_tube::{
    params::Voicing as TubeVoicing, ports as tube_ports, stage::latency_for as tube_latency_for,
    tubes as tube_types,
};
// The headroom the chain leaves and the load's response, for the TUI's pane
// The bloom's cap, for the web's readout
pub use svolder_tube::{
    load::{BLOOM_MAX_DB as TUBE_BLOOM_MAX_DB, response_db as tube_load_response_db},
    presets::RESERVE_DB as TUBE_RESERVE_DB,
};

/// The vertical range in dB the load's response is drawn in, on every front.
pub const TUBE_CURVE_DB: [f64; 2] = [-1.0, 4.0];

/// Where the four imperfections that age the amp (grid memory, heat, mismatch and drift) stand
/// as a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImperfectionsState {
    /// All at the realistic figure or above.
    Realistic,
    /// All at zero.
    None,
    /// Anything else.
    Adjusted,
}

/// Every preset: the voicing presets first, then the headphone loads.
pub const TUBE_PRESETS: [TubePreset; 5] = [
    TubePreset::ModernOtl,
    TubePreset::ClassicOtl,
    TubePreset::Load300Dynamic,
    TubePreset::Load32Dynamic,
    TubePreset::LoadPlanar,
];

/// The environment variable that names a plugin file to load in place of the embedded one.
pub const PLUGIN_ENV: &str = "SVOLDER_TUBE_PLUGIN";

/// The voicings, in port order.
pub const VOICINGS: [Voicing; 4] = [
    Voicing::Otl,
    Voicing::Hybrid,
    Voicing::Set,
    Voicing::PushPull,
];

/// The words the screens and the file use for a voicing.
pub fn voicing_word(voicing: Voicing) -> &'static str {
    match voicing {
        Voicing::Otl => "otl",
        Voicing::Hybrid => "hybrid",
        Voicing::Set => "set",
        Voicing::PushPull => "push_pull",
    }
}

/// What a screen calls a voicing: "OTL", "Hybrid", "SET", "Push-pull".
pub fn voicing_label(voicing: Voicing) -> &'static str {
    match voicing {
        Voicing::Otl => "OTL",
        Voicing::Hybrid => "Hybrid",
        Voicing::Set => "SET",
        Voicing::PushPull => "Push-pull",
    }
}

/// The range of a voicing's output impedance in ohms: Modern and Classic OTL 25 to 120, Hybrid
/// 0.1 to 1, SET 16 to 38, Push-pull 2 to 16.
pub fn zout_range(voicing: Voicing) -> (f32, f32) {
    match voicing {
        Voicing::Otl => (25.0, 120.0),
        Voicing::Hybrid => (0.1, 1.0),
        Voicing::Set => (16.0, 38.0),
        Voicing::PushPull => (2.0, 16.0),
    }
}

/// Everything the tube stage is told: the voicing, each voicing's own knobs, the headphone load,
/// the imperfections and whether the drive follows the computer's volume.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(from = "Raw", into = "Raw")]
pub struct TubeSettings {
    /// The voicing that plays.
    pub voicing: Voicing,
    /// The knobs of each voicing, in port order (OTL, Hybrid, SET, Push-pull).
    pub per_voicing: [VoicingKnobs; 4],
    /// The headphone load, shared by the voicings.
    pub load: Load,
    /// The imperfections, shared by the voicings.
    pub imperfections: Imperfections,
    /// Whether the colour follows the computer's volume as well as the music's level.
    pub drive_follows_volume: bool,
    /// The saved voicing was not a voicing's number: the file reader sets it, and
    /// [`TubeSettings::repaired`] warns and clears it. The voicing is the stock one meanwhile.
    pub voicing_unreadable: bool,
}

impl Default for TubeSettings {
    /// The stock settings: OTL, every voicing at its stock knobs, the stock load and
    /// imperfections, the drive not following the volume.
    fn default() -> TubeSettings {
        let defaults = Params::default();
        TubeSettings {
            voicing: Voicing::Otl,
            per_voicing: VOICINGS.map(stock_knobs),
            load: defaults.load,
            imperfections: defaults.imperfections,
            drive_follows_volume: false,
            voicing_unreadable: false,
        }
    }
}

/// The stock knobs of `voicing`, with the output impedance held to the voicing's range.
fn stock_knobs(voicing: Voicing) -> VoicingKnobs {
    held_zout(voicing, presets::stock(voicing))
}

/// `knobs` with the output impedance held to the range of `voicing`.
fn held_zout(voicing: Voicing, mut knobs: VoicingKnobs) -> VoicingKnobs {
    let (low, high) = zout_range(voicing);
    knobs.zout = knobs.zout.clamp(low, high);
    knobs
}

/// Whether `v` is a number inside `spec`'s range.
fn within(spec: &PortSpec, v: f32) -> bool {
    v.is_finite() && v >= spec.min && v <= spec.max
}

/// The port of the table by name.
fn port(name: &str) -> &'static PortSpec {
    (0..CONTROL_INS)
        .map(ports::control)
        .find(|spec| spec.name == name)
        .expect("the port table has the port")
}

/// The first of `knobs`' values that is not usable for `voicing`: its name and range, for the
/// words of a refusal.
fn bad_knob(voicing: Voicing, knobs: &VoicingKnobs) -> Option<String> {
    let range = |name: &str, v: f32| {
        let spec = port(name);
        (!within(spec, v)).then(|| format!("{name} {v} is not in {} to {}", spec.min, spec.max))
    };
    let (low, high) = zout_range(voicing);
    let t = &knobs.tuning;
    range("tube", f32::from(knobs.tube))
        .or_else(|| range("number", knobs.number as f32))
        .or_else(|| range("amount", knobs.amount_db))
        .or_else(|| range("even", knobs.even))
        .or_else(|| range("warmth", knobs.warmth))
        .or_else(|| range("sag", knobs.sag))
        .or_else(|| {
            (!(knobs.zout.is_finite() && knobs.zout >= low && knobs.zout <= high))
                .then(|| format!("zout {} is not in {low} to {high}", knobs.zout))
        })
        .or_else(|| range("t_sag_att", t.sag_att_ms))
        .or_else(|| range("t_sag_rel", t.sag_rel_ms))
        .or_else(|| range("t_grid", t.grid_ms))
        .or_else(|| range("t_heat", t.heat_s))
        .or_else(|| range("t_bias", t.bias_offset))
}

/// The first of the load's values that is not usable.
fn bad_load(load: &Load) -> Option<String> {
    [
        ("zload", load.rating_ohm),
        ("res_hz", load.res_hz),
        ("peak", load.peak),
    ]
    .into_iter()
    .find_map(|(name, v)| {
        let spec = port(name);
        (!within(spec, v)).then(|| format!("{name} {v} is not in {} to {}", spec.min, spec.max))
    })
}

/// The first of the imperfections' values that is not usable.
fn bad_imperfection(i: &Imperfections) -> Option<String> {
    [
        ("grid", i.grid),
        ("heat", i.heat),
        ("mismatch", i.mismatch),
        ("drift", i.drift),
        ("noise", i.noise),
    ]
    .into_iter()
    .find_map(|(name, v)| {
        let spec = port(name);
        (!within(spec, v)).then(|| format!("{name} {v} is not in {} to {}", spec.min, spec.max))
    })
}

/// What the voicing's preset menu reads when the settings are not a custom set.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VoicingPreset {
    /// A named preset of the voicing (Modern or Classic OTL).
    Named(TubePreset),
    /// A voicing with no named preset, at its stock knobs.
    Stock,
}

impl TubeSettings {
    /// The knobs of the voicing that plays.
    pub fn knobs(&self) -> &VoicingKnobs {
        &self.per_voicing[self.voicing.index() as usize]
    }

    /// The knobs of the voicing that plays, to change.
    pub fn knobs_mut(&mut self) -> &mut VoicingKnobs {
        &mut self.per_voicing[self.voicing.index() as usize]
    }

    /// The plugin's control values for these settings, `on` as given: in port order.
    pub fn ports(&self, on: bool) -> [f32; CONTROL_INS] {
        Params::new(
            on,
            self.voicing,
            self.knobs(),
            &self.load,
            &self.imperfections,
            0.0,
        )
        .to_ports()
    }

    /// Why these settings cannot be played, in words that name the value and its range: `None`
    /// when every value is a number inside the plugin's range (and the output impedance inside
    /// its voicing's).
    pub fn problem(&self) -> Option<String> {
        if self.voicing_unreadable {
            return Some("the voicing is not one of 0 to 3".to_string());
        }
        for voicing in VOICINGS {
            if let Some(why) = bad_knob(voicing, &self.per_voicing[voicing.index() as usize]) {
                return Some(format!("{}: {why}", voicing_word(voicing)));
            }
        }
        bad_load(&self.load).or_else(|| bad_imperfection(&self.imperfections))
    }

    /// These settings with each voicing's knobs, the load and the imperfections that are not
    /// usable replaced by their stock values, and a warning for each replacement.
    pub fn repaired(mut self) -> (TubeSettings, Vec<String>) {
        let stock = TubeSettings::default();
        let mut warnings = Vec::new();
        if self.voicing_unreadable {
            warnings.push(format!(
                "the saved tube voicing is not one of 0 to 3: {} is used",
                voicing_word(stock.voicing)
            ));
            self.voicing = stock.voicing;
            self.voicing_unreadable = false;
        }
        for voicing in VOICINGS {
            let at = voicing.index() as usize;
            if let Some(why) = bad_knob(voicing, &self.per_voicing[at]) {
                warnings.push(format!(
                    "the saved {} tube settings are not usable ({why}): its stock values are used",
                    voicing_word(voicing)
                ));
                self.per_voicing[at] = stock.per_voicing[at];
            }
        }
        if let Some(why) = bad_load(&self.load) {
            warnings.push(format!(
                "the saved tube load is not usable ({why}): the stock load is used"
            ));
            self.load = stock.load;
        }
        if let Some(why) = bad_imperfection(&self.imperfections) {
            warnings.push(format!(
                "the saved tube imperfections are not usable ({why}): the stock ones are used"
            ));
            self.imperfections = stock.imperfections;
        }
        (self, warnings)
    }

    /// The level change in dB that the voicing's output impedance makes between the load at its
    /// peak impedance and at its rated one.
    pub fn bloom_db(&self) -> f32 {
        svolder_tube::load::bloom_db(self.knobs().zout, &self.load)
    }

    /// These settings with the voicing's preset applied (a load preset changes the load, a
    /// voicing preset the voicing and its knobs); `None` for a preset that names neither.
    pub fn with_preset(mut self, preset: TubePreset) -> Option<TubeSettings> {
        if let Some((voicing, knobs)) = presets::voicing_preset(preset) {
            self.voicing = voicing;
            self.per_voicing[voicing.index() as usize] = held_zout(voicing, knobs);
            return Some(self);
        }
        self.load = presets::load_preset(preset)?;
        Some(self)
    }

    /// Whether `other` is the same settings but for the playing voicing's tube number: a rolled
    /// tube is still the preset.
    pub fn same_but_number(&self, other: &TubeSettings) -> bool {
        let mut other = *other;
        other.knobs_mut().number = self.knobs().number;
        other.per_voicing == self.per_voicing
    }

    /// The preset the playing voicing is on: the named one whose knobs these are (a roll keeps
    /// it), `Stock` for a voicing with no named preset at its stock knobs, `None` (Custom) once a
    /// knob moved.
    pub fn voicing_preset(&self) -> Option<VoicingPreset> {
        let mut named = TUBE_PRESETS
            .into_iter()
            .filter(|preset| {
                presets::voicing_preset(*preset).is_some_and(|(v, _)| v == self.voicing)
            })
            .peekable();
        if named.peek().is_none() {
            return self
                .same_but_number(&self.reset())
                .then_some(VoicingPreset::Stock);
        }
        named
            .find(|preset| {
                self.with_preset(*preset)
                    .is_some_and(|with| self.same_but_number(&with))
            })
            .map(VoicingPreset::Named)
    }

    /// Whether `preset` is what these settings are: a voicing preset by
    /// [`voicing_preset`](Self::voicing_preset), a load preset by the load.
    pub fn is_preset(&self, preset: TubePreset) -> bool {
        match sets_voicing_knobs(preset) {
            true => self.voicing_preset() == Some(VoicingPreset::Named(preset)),
            false => self
                .with_preset(preset)
                .is_some_and(|with| with.load == self.load),
        }
    }

    /// Where the four aging imperfections (grid memory, heat, mismatch and drift) stand as a
    /// group; the noise floor is not one of them.
    pub fn imperfections_state(&self) -> ImperfectionsState {
        let i = &self.imperfections;
        let four = [i.grid, i.heat, i.mismatch, i.drift];
        if four.iter().all(|share| *share >= 100.0) {
            ImperfectionsState::Realistic
        } else if four.iter().all(|share| *share <= 0.0) {
            ImperfectionsState::None
        } else {
            ImperfectionsState::Adjusted
        }
    }

    /// The value of the knob the port table calls `name`, as the plugin holds it; `None` for a
    /// name that is not a knob (the switch, the voicing and the input offset are not).
    pub fn value(&self, name: &str) -> Option<f32> {
        let k = self.knobs();
        Some(match name {
            "amount" => k.amount_db,
            "even" => k.even,
            "warmth" => k.warmth,
            "sag" => k.sag,
            "zout" => k.zout,
            "tube" => f32::from(k.tube),
            "number" => k.number as f32,
            "t_sag_att" => k.tuning.sag_att_ms,
            "t_sag_rel" => k.tuning.sag_rel_ms,
            "t_grid" => k.tuning.grid_ms,
            "t_heat" => k.tuning.heat_s,
            "t_bias" => k.tuning.bias_offset,
            "zload" => self.load.rating_ohm,
            "res_hz" => self.load.res_hz,
            "peak" => self.load.peak,
            "grid" => self.imperfections.grid,
            "heat" => self.imperfections.heat,
            "mismatch" => self.imperfections.mismatch,
            "drift" => self.imperfections.drift,
            "noise" => self.imperfections.noise,
            _ => return None,
        })
    }

    /// These settings with the current voicing's knobs back at their stock values.
    pub fn reset(mut self) -> TubeSettings {
        *self.knobs_mut() = stock_knobs(self.voicing);
        self
    }

    /// The settings a tube change leaves: the one place that says what each change does to them
    /// (`On` and `Off` leave them as they are). A roll takes its number from `seed`. A change that
    /// cannot be applied is a refusal in words.
    pub fn after(self, op: &TubeOp, seed: u32) -> Result<TubeSettings, TubeRefusal> {
        match *op {
            TubeOp::On | TubeOp::Off => Ok(self),
            TubeOp::Set(settings) => match settings.problem() {
                Some(why) => Err(TubeRefusal {
                    message: format!("the tube settings cannot be used: {why}"),
                    hint: "Set every value inside its range",
                }),
                None => Ok(settings),
            },
            TubeOp::Voicing(voicing) => {
                let mut settings = self;
                settings.voicing = voicing;
                Ok(settings)
            }
            TubeOp::Preset(preset) => self.with_preset(preset).ok_or_else(|| TubeRefusal {
                message: format!("{preset:?} is not a tube preset"),
                hint: "Name a voicing preset or a load preset",
            }),
            TubeOp::Roll => Ok(self.rolled(seed)),
            TubeOp::Reset => Ok(self.reset()),
        }
    }

    /// These settings with a new tube number in the current voicing, never the one it has.
    pub fn rolled(mut self, seed: u32) -> TubeSettings {
        let was = self.knobs().number;
        let mut number = (seed ^ was.wrapping_mul(2_654_435_761)) % 65_536;
        if number == was {
            number = (number + 1) % 65_536;
        }
        self.knobs_mut().number = number;
        self
    }
}

/// Why a tube change cannot be applied: what is wrong, and what to do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TubeRefusal {
    /// What is wrong.
    pub message: String,
    /// What to do about it.
    pub hint: &'static str,
}

/// One change of the tube stage.
#[derive(Clone, Copy, Debug, PartialEq)]
#[allow(clippy::large_enum_variant)] // a change is made and consumed at once, never stored
pub enum TubeOp {
    /// Switch the colour on with the settings as they stand.
    On,
    /// Switch it off.
    Off,
    /// Replace the settings; sent to a stage that plays on the next tick, the newest winning.
    Set(TubeSettings),
    /// Play another voicing, which keeps its own knobs.
    Voicing(Voicing),
    /// Apply a preset (a voicing's or the load's).
    Preset(TubePreset),
    /// Roll a new tube: a new number in the current voicing.
    Roll,
    /// The current voicing's knobs back to stock.
    Reset,
}

/// The tube stage as a screen shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TubeView {
    /// Whether the colour plays.
    pub on: bool,
    /// Whether the running chain holds the tube node (on or off): once it does, switching on is
    /// seamless.
    pub loaded: bool,
    /// The settings.
    pub settings: TubeSettings,
    /// The level change in dB between the load at its peak impedance and at its rated one.
    pub bloom_db: f32,
    /// How far under unity the chain plays while the node is in it, in dB.
    pub reserve_db: f32,
    /// The stage's latency in host samples at the graph's rate.
    pub latency: u32,
    /// What there is to say: why it turned itself off, why it could not load, what was wrong in
    /// the saved settings.
    #[serde(default)]
    pub note: Option<String>,
}

impl Default for TubeView {
    /// A stage that was never switched on, with the stock settings.
    fn default() -> TubeView {
        let settings = TubeSettings::default();
        TubeView {
            on: false,
            loaded: false,
            bloom_db: settings.bloom_db(),
            settings,
            reserve_db: 0.0,
            latency: 0,
            note: None,
        }
    }
}

/// The embedded plugin, or the file `SVOLDER_TUBE_PLUGIN` names, as bytes with the hash that
/// names its file.
fn plugin_bytes(source: Option<&Path>) -> Result<(Vec<u8>, String), String> {
    match source {
        Some(path) => {
            let bytes =
                std::fs::read(path).map_err(|e| format!("{PLUGIN_ENV} {}: {e}", path.display()))?;
            let digest = ring::digest::digest(&ring::digest::SHA256, &bytes);
            let hash: String = digest
                .as_ref()
                .iter()
                .take(6)
                .map(|byte| format!("{byte:02x}"))
                .collect();
            Ok((bytes, hash))
        }
        None => Ok((
            svolder_tube_so::PLUGIN.to_vec(),
            svolder_tube_so::PLUGIN_HASH.to_string(),
        )),
    }
}

/// The file name of a plugin with `hash`.
fn plugin_name(hash: &str) -> String {
    format!("svolder-tube-{hash}.so")
}

/// The plugin the chain loads, written under `dir` when it is not there: the path to name in the
/// config. `source` is the file that replaces the embedded plugin (see [`PLUGIN_ENV`]). A name
/// that carries the hash of the bytes is a file that already holds them, so one that exists is
/// left; a new one is written beside its place and renamed over it.
pub fn deliver(dir: &Path, source: Option<&Path>) -> Result<PathBuf, String> {
    let (bytes, hash) = plugin_bytes(source)?;
    let path = dir.join(plugin_name(&hash));
    if std::fs::metadata(&path).is_ok_and(|meta| meta.is_file() && meta.len() == bytes.len() as u64)
    {
        return Ok(path);
    }
    super::write_atomically(&path, &bytes).map_err(|e| {
        format!(
            "the tube plugin could not be written to {}: {e}",
            path.display()
        )
    })?;
    Ok(path)
}

/// Remove every `svolder-tube-*.so` under `dir` but `keep` (none kept when `None`): what is left
/// of the plugins earlier chains loaded. Best effort.
pub fn sweep(dir: &Path, keep: Option<&Path>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let ours = name.starts_with("svolder-tube-") && name.ends_with(".so");
        if ours && keep != Some(entry.path().as_path()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// What the chain's config asks of the tube stage: the settings its node starts with and where the
/// plugin comes from.
#[derive(Clone, Debug, PartialEq)]
pub struct TubeConf {
    /// The settings the node's ports hold in the config.
    pub settings: TubeSettings,
    /// A file to load in place of the embedded plugin (see [`PLUGIN_ENV`]).
    pub source: Option<PathBuf>,
    /// The plugin file the config names, once it was written ([`deliver`]); the config has no
    /// node while it is `None`.
    pub path: Option<PathBuf>,
}

// --- the state file's table ---------------------------------------------------------------

/// A value of the `[tube]` table as the file holds it: a number of either type, a switch, or
/// anything else, which reads as no usable value and never as an unreadable file.
#[derive(Clone, Copy, Debug)]
enum Loose {
    Int(i64),
    Float(f64),
    Flag(bool),
    Other,
}

impl Loose {
    /// The value as a plain number: NaN for what is not one, so a range check refuses it.
    fn number(self) -> f64 {
        match self {
            Loose::Int(v) => v as f64,
            Loose::Float(v) => v,
            Loose::Flag(_) | Loose::Other => f64::NAN,
        }
    }

    /// The value as a whole number, `None` for one that is not or that does not fit `max`.
    fn whole(self, max: u32) -> Option<u32> {
        let v = self.number();
        (v.is_finite() && v.fract() == 0.0 && v >= 0.0 && v <= f64::from(max)).then_some(v as u32)
    }

    /// A tube number from a file: one that is not a whole number in the type's range is kept as
    /// the type's top, which no plugin range holds, so the repair sees it.
    fn small(self) -> u8 {
        self.whole(u32::from(u8::MAX)).map_or(u8::MAX, |v| v as u8)
    }

    fn large(self) -> u32 {
        self.whole(u32::MAX).unwrap_or(u32::MAX)
    }

    /// The value as a switch; `None` for one that is not a switch or a number.
    fn flag(self) -> Option<bool> {
        match self {
            Loose::Flag(v) => Some(v),
            Loose::Int(v) => Some(v != 0),
            Loose::Float(_) | Loose::Other => None,
        }
    }
}

impl Serialize for Loose {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match *self {
            Loose::Int(v) => serializer.serialize_i64(v),
            Loose::Float(v) => serializer.serialize_f64(v),
            Loose::Flag(v) => serializer.serialize_bool(v),
            Loose::Other => serializer.serialize_f64(f64::NAN),
        }
    }
}

impl<'de> Deserialize<'de> for Loose {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Loose, D::Error> {
        use serde::de::{IgnoredAny, MapAccess, SeqAccess, Visitor};
        struct Any;
        impl<'de> Visitor<'de> for Any {
            type Value = Loose;

            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a number")
            }

            fn visit_i64<E>(self, v: i64) -> Result<Loose, E> {
                Ok(Loose::Int(v))
            }

            fn visit_u64<E>(self, v: u64) -> Result<Loose, E> {
                Ok(i64::try_from(v).map_or(Loose::Float(v as f64), Loose::Int))
            }

            fn visit_f64<E>(self, v: f64) -> Result<Loose, E> {
                Ok(Loose::Float(v))
            }

            fn visit_bool<E>(self, v: bool) -> Result<Loose, E> {
                Ok(Loose::Flag(v))
            }

            fn visit_str<E>(self, _: &str) -> Result<Loose, E> {
                Ok(Loose::Other)
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Loose, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Loose::Other)
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Loose, A::Error> {
                while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(Loose::Other)
            }
        }
        deserializer.deserialize_any(Any)
    }
}

/// A number as the file holds it: the shortest text of the `f32`.
fn wide(v: f32) -> Option<Loose> {
    Some(Loose::Float(super::live::port_value(v)))
}

/// A voicing's knobs as the file holds them; a value that is not there is the stock one.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct RawKnobs {
    tube: Option<Loose>,
    #[serde(rename = "amount")]
    amount_db: Option<Loose>,
    even: Option<Loose>,
    warmth: Option<Loose>,
    sag: Option<Loose>,
    zout: Option<Loose>,
    number: Option<Loose>,
    #[serde(rename = "t_sag_att")]
    sag_att_ms: Option<Loose>,
    #[serde(rename = "t_sag_rel")]
    sag_rel_ms: Option<Loose>,
    #[serde(rename = "t_grid")]
    grid_ms: Option<Loose>,
    #[serde(rename = "t_heat")]
    heat_s: Option<Loose>,
    #[serde(rename = "t_bias")]
    bias_offset: Option<Loose>,
}

/// A number from the file as an `f32`, the stock one when the file lacks it.
fn real(v: Option<Loose>, stock: f32) -> f32 {
    v.map_or(stock, |v| v.number() as f32)
}

impl RawKnobs {
    fn of(k: &VoicingKnobs) -> RawKnobs {
        RawKnobs {
            tube: Some(Loose::Int(i64::from(k.tube))),
            amount_db: wide(k.amount_db),
            even: wide(k.even),
            warmth: wide(k.warmth),
            sag: wide(k.sag),
            zout: wide(k.zout),
            number: Some(Loose::Int(i64::from(k.number))),
            sag_att_ms: wide(k.tuning.sag_att_ms),
            sag_rel_ms: wide(k.tuning.sag_rel_ms),
            grid_ms: wide(k.tuning.grid_ms),
            heat_s: wide(k.tuning.heat_s),
            bias_offset: wide(k.tuning.bias_offset),
        }
    }

    /// The knobs, a value the file lacks taken from `stock`.
    fn into_knobs(self, stock: VoicingKnobs) -> VoicingKnobs {
        VoicingKnobs {
            tube: self.tube.map_or(stock.tube, Loose::small),
            amount_db: real(self.amount_db, stock.amount_db),
            even: real(self.even, stock.even),
            warmth: real(self.warmth, stock.warmth),
            sag: real(self.sag, stock.sag),
            zout: real(self.zout, stock.zout),
            number: self.number.map_or(stock.number, Loose::large),
            tuning: Tuning {
                sag_att_ms: real(self.sag_att_ms, stock.tuning.sag_att_ms),
                sag_rel_ms: real(self.sag_rel_ms, stock.tuning.sag_rel_ms),
                grid_ms: real(self.grid_ms, stock.tuning.grid_ms),
                heat_s: real(self.heat_s, stock.tuning.heat_s),
                bias_offset: real(self.bias_offset, stock.tuning.bias_offset),
            },
        }
    }
}

/// The load as the file holds it.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct RawLoad {
    #[serde(rename = "zload")]
    rating_ohm: Option<Loose>,
    res_hz: Option<Loose>,
    peak: Option<Loose>,
}

/// The imperfections as the file holds them.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct RawImperfections {
    grid: Option<Loose>,
    heat: Option<Loose>,
    mismatch: Option<Loose>,
    drift: Option<Loose>,
    noise: Option<Loose>,
}

/// The keys of the `[tube]` table.
pub const TABLE_KEYS: [&str; 8] = [
    "voicing",
    "drive_follows_volume",
    "load",
    "imperfections",
    "otl",
    "hybrid",
    "set",
    "push_pull",
];

/// The keys of the tube's `load` table: the names of the load's ports.
pub const LOAD_KEYS: [&str; 3] = ["zload", "res_hz", "peak"];

/// The keys of the tube's `imperfections` table: the names of the imperfections' ports.
pub const IMPERFECTION_KEYS: [&str; 5] = ["grid", "heat", "mismatch", "drift", "noise"];

/// The keys of a voicing's table under the tube's: the names of the knobs' ports.
pub const KNOB_KEYS: [&str; 12] = [
    "tube",
    "amount",
    "even",
    "warmth",
    "sag",
    "zout",
    "number",
    "t_sag_att",
    "t_sag_rel",
    "t_grid",
    "t_heat",
    "t_bias",
];

/// The keys of a `[tube]` table that the settings do not read, as dotted paths below the table
/// (`otl.amount_db`); empty for a table of known keys and for a value that is not a table.
pub fn unknown_keys(tube: &toml::Value) -> Vec<String> {
    let mut found = Vec::new();
    let Some(table) = tube.as_table() else {
        return found;
    };
    let mut check = |at: &str, table: &toml::Table, known: &[&str]| {
        for key in table.keys().filter(|k| !known.contains(&k.as_str())) {
            found.push(if at.is_empty() {
                key.clone()
            } else {
                format!("{at}.{key}")
            });
        }
    };
    check("", table, &TABLE_KEYS);
    for (name, known) in [
        ("load", &LOAD_KEYS[..]),
        ("imperfections", &IMPERFECTION_KEYS[..]),
        ("otl", &KNOB_KEYS[..]),
        ("hybrid", &KNOB_KEYS[..]),
        ("set", &KNOB_KEYS[..]),
        ("push_pull", &KNOB_KEYS[..]),
    ] {
        if let Some(sub) = table.get(name).and_then(toml::Value::as_table) {
            check(name, sub, known);
        }
    }
    found
}

/// The `[tube]` table of the state file.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Raw {
    voicing: Option<Loose>,
    drive_follows_volume: Option<Loose>,
    load: RawLoad,
    imperfections: RawImperfections,
    otl: Option<RawKnobs>,
    hybrid: Option<RawKnobs>,
    set: Option<RawKnobs>,
    push_pull: Option<RawKnobs>,
}

impl From<TubeSettings> for Raw {
    fn from(s: TubeSettings) -> Raw {
        let knobs = |v: Voicing| Some(RawKnobs::of(&s.per_voicing[v.index() as usize]));
        Raw {
            voicing: Some(Loose::Int(i64::from(s.voicing.index()))),
            drive_follows_volume: Some(Loose::Flag(s.drive_follows_volume)),
            load: RawLoad {
                rating_ohm: wide(s.load.rating_ohm),
                res_hz: wide(s.load.res_hz),
                peak: wide(s.load.peak),
            },
            imperfections: RawImperfections {
                grid: wide(s.imperfections.grid),
                heat: wide(s.imperfections.heat),
                mismatch: wide(s.imperfections.mismatch),
                drift: wide(s.imperfections.drift),
                noise: wide(s.imperfections.noise),
            },
            otl: knobs(Voicing::Otl),
            hybrid: knobs(Voicing::Hybrid),
            set: knobs(Voicing::Set),
            push_pull: knobs(Voicing::PushPull),
        }
    }
}

impl From<Raw> for TubeSettings {
    fn from(raw: Raw) -> TubeSettings {
        let stock = TubeSettings::default();
        let knobs = |v: Option<RawKnobs>, voicing: Voicing| {
            let at = voicing.index() as usize;
            v.map_or(stock.per_voicing[at], |k| {
                k.into_knobs(stock.per_voicing[at])
            })
        };
        // A voicing that is not 0 to 3 is the stock one, and says so when the settings are
        // repaired.
        let voicing = raw.voicing.map(|v| v.whole(3));
        TubeSettings {
            voicing: voicing.flatten().map_or(stock.voicing, Voicing::from_index),
            voicing_unreadable: voicing == Some(None),
            per_voicing: [
                knobs(raw.otl, Voicing::Otl),
                knobs(raw.hybrid, Voicing::Hybrid),
                knobs(raw.set, Voicing::Set),
                knobs(raw.push_pull, Voicing::PushPull),
            ],
            load: Load {
                rating_ohm: real(raw.load.rating_ohm, stock.load.rating_ohm),
                res_hz: real(raw.load.res_hz, stock.load.res_hz),
                peak: real(raw.load.peak, stock.load.peak),
            },
            imperfections: Imperfections {
                grid: real(raw.imperfections.grid, stock.imperfections.grid),
                heat: real(raw.imperfections.heat, stock.imperfections.heat),
                mismatch: real(raw.imperfections.mismatch, stock.imperfections.mismatch),
                drift: real(raw.imperfections.drift, stock.imperfections.drift),
                noise: real(raw.imperfections.noise, stock.imperfections.noise),
            },
            drive_follows_volume: raw
                .drive_follows_volume
                .and_then(Loose::flag)
                .unwrap_or(stock.drive_follows_volume),
        }
    }
}

/// Whether a preset sets every knob of its voicing (a voicing preset does; a load preset sets the
/// load and no knob).
pub fn sets_voicing_knobs(preset: TubePreset) -> bool {
    presets::voicing_preset(preset).is_some()
}

/// The level of the quiet test tone, dBFS.
const RISE_QUIET_DBFS: f64 = -60.0;
/// The level of the loud test tone, dBFS.
const RISE_LOUD_DBFS: f64 = -12.0;
/// The test tone's frequency in Hz; a prime, so a whole number of its cycles takes whole seconds.
const RISE_TONE_HZ: f64 = 997.0;

/// How much louder (dB) a -60 dBFS 997 Hz sine comes out of the stage than a -12 dBFS one,
/// relative to their input levels: the low-level rise of `settings` with the stage on. It is what
/// the colour does to quiet passages against loud ones; peaks stay under the chain's ceiling.
///
/// The settings are played on the real stage at `rate_hz` (48 kHz when it is 0 or one the stage
/// refuses; the rise moves by at most 0.01 dB across rates) with noise and drift at 0 and no input
/// offset. The stage settles, runs a second of the tone, and the figure is the RMS of the next
/// second (whole cycles of the tone). That is two seconds of audio for each of the two tones, so
/// call it off the async loop. `None` when the stage cannot be built.
pub fn low_level_rise_db(settings: &TubeSettings, rate_hz: u32) -> Option<f32> {
    use std::mem::MaybeUninit;
    use svolder_tube::stage::Stage;

    let rate = if rate_hz == 0 || rate_hz > svolder_tube::stage::MAX_RATE_HZ {
        48_000
    } else {
        rate_hz
    };
    let mut imperfections = settings.imperfections;
    imperfections.noise = 0.0;
    imperfections.drift = 0.0;
    let params = Params::new(
        true,
        settings.voicing,
        settings.knobs(),
        &settings.load,
        &imperfections,
        0.0,
    );
    let gain_db = |dbfs: f64| -> Option<f64> {
        // The stage is too big to build on a stack: it lives on the heap.
        let mut slot = Box::new(MaybeUninit::<Stage>::uninit());
        if !Stage::init(&mut slot, rate) {
            return None;
        }
        // SAFETY: `init` initialised the slot.
        let mut stage = unsafe { Box::from_raw(Box::into_raw(slot) as *mut Stage) };
        stage.set(&params);
        // The settle takes a fraction of a second; the guard stops it at one second of samples.
        let mut guard = 0;
        while stage.settling() && guard < rate {
            stage.process(&mut [0.0f32; 64], &mut [0.0f32; 64]);
            guard += 64;
        }
        let lead = rate as usize;
        let amp = 10f64.powf(dbfs / 20.0);
        let w = 2.0 * std::f64::consts::PI * RISE_TONE_HZ / f64::from(rate);
        let (mut sum, mut count) = (0.0f64, 0usize);
        let mut at = 0usize;
        while at < 2 * lead {
            // A block never straddles the end of the settle second.
            let n = 64.min(if at < lead { lead - at } else { 2 * lead - at });
            let mut l: Vec<f32> = (at..at + n)
                .map(|i| (amp * (w * i as f64).sin()) as f32)
                .collect();
            let mut r = l.clone();
            stage.process(&mut l, &mut r);
            if at >= lead {
                for (a, b) in l.iter().zip(&r) {
                    sum += f64::from(*a).powi(2) + f64::from(*b).powi(2);
                    count += 2;
                }
            }
            at += n;
        }
        // The input is a sine of peak `amp`, whose RMS is `amp` over the root of two.
        Some(10.0 * (sum / count as f64).log10() - (dbfs - 3.0103))
    };
    match (gain_db(RISE_QUIET_DBFS), gain_db(RISE_LOUD_DBFS)) {
        (Some(quiet), Some(loud)) => Some((quiet - loud) as f32),
        _ => None,
    }
}

#[cfg(test)]
mod tests;
