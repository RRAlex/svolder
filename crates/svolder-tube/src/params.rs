// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The stage's settings, and their mapping to and from the plugin's control ports.

use crate::ports::{CONTROL_INS, control, sanitize};

/// The four voicings.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Voicing {
    /// Output-transformerless: the port value 0.
    Otl,
    /// Hybrid: the port value 1.
    Hybrid,
    /// Single-ended triode: the port value 2.
    Set,
    /// Push-pull: the port value 3.
    PushPull,
}

impl Voicing {
    /// The voicing a port value names; anything above the last voicing gives the last one, as
    /// [`Params::from_ports`] clamps the port.
    pub fn from_index(i: u32) -> Voicing {
        match i {
            0 => Voicing::Otl,
            1 => Voicing::Hybrid,
            2 => Voicing::Set,
            _ => Voicing::PushPull,
        }
    }

    /// The port value of this voicing.
    pub fn index(self) -> u32 {
        match self {
            Voicing::Otl => 0,
            Voicing::Hybrid => 1,
            Voicing::Set => 2,
            Voicing::PushPull => 3,
        }
    }
}

/// The raw constants behind the knobs; 0 in a time means the voicing's own value.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tuning {
    /// Sag attack in ms.
    pub sag_att_ms: f32,
    /// Sag release in ms.
    pub sag_rel_ms: f32,
    /// Grid recovery in ms.
    pub grid_ms: f32,
    /// Heat time in seconds.
    pub heat_s: f32,
    /// Bias offset, -1 to 1.
    pub bias_offset: f32,
}

/// The knobs of one voicing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VoicingKnobs {
    /// Which tube: 0 stock, 1 and 2 the alternatives.
    pub tube: u8,
    /// The drive in dB.
    pub amount_db: f32,
    /// The even-harmonic share, 0 to 100.
    pub even: f32,
    /// The warmth, 0 to 100.
    pub warmth: f32,
    /// The supply sag, 0 to 100.
    pub sag: f32,
    /// The source's output impedance in ohms.
    pub zout: f32,
    /// The tube number, the seed of the imperfections.
    pub number: u32,
    /// The raw constants.
    pub tuning: Tuning,
}

/// The headphone the stage is loaded with.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Load {
    /// The rated impedance in ohms.
    pub rating_ohm: f32,
    /// The resonance in Hz.
    pub res_hz: f32,
    /// The peak impedance as a multiple of the rating.
    pub peak: f32,
}

/// How far each imperfection runs, 0 to 100 percent of the realistic figure.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Imperfections {
    /// Grid memory.
    pub grid: f32,
    /// Heat.
    pub heat: f32,
    /// Channel mismatch.
    pub mismatch: f32,
    /// Drift.
    pub drift: f32,
    /// Noise floor.
    pub noise: f32,
}

/// Everything the stage is told: one value per control port.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// Whether the tube colour is on.
    pub on: bool,
    /// The voicing.
    pub voicing: Voicing,
    /// The voicing's knobs.
    pub knobs: VoicingKnobs,
    /// The headphone load.
    pub load: Load,
    /// The imperfections.
    pub imperfections: Imperfections,
    /// The input offset in dB.
    pub offset_db: f32,
}

/// The control port index of each field, relative to the first control input; each is derived
/// from the port table's own index constants.
mod slot {
    use crate::ports;

    #[allow(
        clippy::eq_op,
        reason = "the first port is the offset base: its own index is 0 by construction"
    )]
    pub const ON: usize = ports::ON - ports::ON;
    pub const VOICING: usize = ports::VOICING - ports::ON;
    pub const TUBE: usize = ports::TUBE - ports::ON;
    pub const NUMBER: usize = ports::NUMBER - ports::ON;
    pub const AMOUNT: usize = ports::AMOUNT - ports::ON;
    pub const EVEN: usize = ports::EVEN - ports::ON;
    pub const WARMTH: usize = ports::WARMTH - ports::ON;
    pub const SAG: usize = ports::SAG - ports::ON;
    pub const ZOUT: usize = ports::ZOUT - ports::ON;
    pub const ZLOAD: usize = ports::ZLOAD - ports::ON;
    pub const RES_HZ: usize = ports::RES_HZ - ports::ON;
    pub const PEAK: usize = ports::PEAK - ports::ON;
    pub const GRID: usize = ports::GRID - ports::ON;
    pub const HEAT: usize = ports::HEAT - ports::ON;
    pub const MISMATCH: usize = ports::MISMATCH - ports::ON;
    pub const DRIFT: usize = ports::DRIFT - ports::ON;
    pub const NOISE: usize = ports::NOISE - ports::ON;
    pub const OFFSET: usize = ports::OFFSET - ports::ON;
    pub const T_SAG_ATT: usize = ports::T_SAG_ATT - ports::ON;
    pub const T_SAG_REL: usize = ports::T_SAG_REL - ports::ON;
    pub const T_GRID: usize = ports::T_GRID - ports::ON;
    pub const T_HEAT: usize = ports::T_HEAT - ports::ON;
    pub const T_BIAS: usize = ports::T_BIAS - ports::ON;
}

impl Params {
    /// The settings as given, unchecked (use [`Params::from_ports`] for untrusted values).
    pub fn new(
        on: bool,
        voicing: Voicing,
        knobs: &VoicingKnobs,
        load: &Load,
        imperfections: &Imperfections,
        offset_db: f32,
    ) -> Params {
        Params {
            on,
            voicing,
            knobs: *knobs,
            load: *load,
            imperfections: *imperfections,
            offset_db,
        }
    }

    /// The settings the control ports hold, in control-port order. Every value is made usable
    /// first: a non-finite one takes the port's default, the rest are clamped into the port's
    /// range, and whole-number ports are rounded.
    pub fn from_ports(v: &[f32; CONTROL_INS]) -> Params {
        let g = |i: usize| sanitize(control(i), v[i]);
        Params {
            on: g(slot::ON) >= 0.5,
            voicing: Voicing::from_index(g(slot::VOICING) as u32),
            knobs: VoicingKnobs {
                tube: g(slot::TUBE) as u8,
                amount_db: g(slot::AMOUNT),
                even: g(slot::EVEN),
                warmth: g(slot::WARMTH),
                sag: g(slot::SAG),
                zout: g(slot::ZOUT),
                number: g(slot::NUMBER) as u32,
                tuning: Tuning {
                    sag_att_ms: g(slot::T_SAG_ATT),
                    sag_rel_ms: g(slot::T_SAG_REL),
                    grid_ms: g(slot::T_GRID),
                    heat_s: g(slot::T_HEAT),
                    bias_offset: g(slot::T_BIAS),
                },
            },
            load: Load {
                rating_ohm: g(slot::ZLOAD),
                res_hz: g(slot::RES_HZ),
                peak: g(slot::PEAK),
            },
            imperfections: Imperfections {
                grid: g(slot::GRID),
                heat: g(slot::HEAT),
                mismatch: g(slot::MISMATCH),
                drift: g(slot::DRIFT),
                noise: g(slot::NOISE),
            },
            offset_db: g(slot::OFFSET),
        }
    }

    /// The control port values of these settings, the inverse of [`Params::from_ports`].
    pub fn to_ports(&self) -> [f32; CONTROL_INS] {
        let mut v = [0.0; CONTROL_INS];
        v[slot::ON] = if self.on { 1.0 } else { 0.0 };
        v[slot::VOICING] = self.voicing.index() as f32;
        v[slot::TUBE] = f32::from(self.knobs.tube);
        v[slot::NUMBER] = self.knobs.number as f32;
        v[slot::AMOUNT] = self.knobs.amount_db;
        v[slot::EVEN] = self.knobs.even;
        v[slot::WARMTH] = self.knobs.warmth;
        v[slot::SAG] = self.knobs.sag;
        v[slot::ZOUT] = self.knobs.zout;
        v[slot::ZLOAD] = self.load.rating_ohm;
        v[slot::RES_HZ] = self.load.res_hz;
        v[slot::PEAK] = self.load.peak;
        v[slot::GRID] = self.imperfections.grid;
        v[slot::HEAT] = self.imperfections.heat;
        v[slot::MISMATCH] = self.imperfections.mismatch;
        v[slot::DRIFT] = self.imperfections.drift;
        v[slot::NOISE] = self.imperfections.noise;
        v[slot::OFFSET] = self.offset_db;
        v[slot::T_SAG_ATT] = self.knobs.tuning.sag_att_ms;
        v[slot::T_SAG_REL] = self.knobs.tuning.sag_rel_ms;
        v[slot::T_GRID] = self.knobs.tuning.grid_ms;
        v[slot::T_HEAT] = self.knobs.tuning.heat_s;
        v[slot::T_BIAS] = self.knobs.tuning.bias_offset;
        v
    }
}

impl Default for Params {
    /// The port defaults: the stage off, OTL, everything at its default.
    fn default() -> Params {
        let mut d = [0.0; CONTROL_INS];
        for (i, slot) in d.iter_mut().enumerate() {
            *slot = control(i).default;
        }
        Params::from_ports(&d)
    }
}
