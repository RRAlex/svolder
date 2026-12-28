// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The stage's settings, and their mapping to and from the plugin's control ports.

use crate::ports::{self, CONTROL_INS, PORTS, control, sanitize};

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
        Params::read(|port| sanitize(&PORTS[port], v[port - ports::ON]))
    }

    /// The settings whose control port `port` (its index in the table) holds `g(port)`, taken as
    /// they are.
    fn read(g: impl Fn(usize) -> f32) -> Params {
        Params {
            on: g(ports::ON) >= 0.5,
            voicing: Voicing::from_index(g(ports::VOICING) as u32),
            knobs: VoicingKnobs {
                tube: g(ports::TUBE) as u8,
                amount_db: g(ports::AMOUNT),
                even: g(ports::EVEN),
                warmth: g(ports::WARMTH),
                sag: g(ports::SAG),
                zout: g(ports::ZOUT),
                number: g(ports::NUMBER) as u32,
                tuning: Tuning {
                    sag_att_ms: g(ports::T_SAG_ATT),
                    sag_rel_ms: g(ports::T_SAG_REL),
                    grid_ms: g(ports::T_GRID),
                    heat_s: g(ports::T_HEAT),
                    bias_offset: g(ports::T_BIAS),
                },
            },
            load: Load {
                rating_ohm: g(ports::ZLOAD),
                res_hz: g(ports::RES_HZ),
                peak: g(ports::PEAK),
            },
            imperfections: Imperfections {
                grid: g(ports::GRID),
                heat: g(ports::HEAT),
                mismatch: g(ports::MISMATCH),
                drift: g(ports::DRIFT),
                noise: g(ports::NOISE),
            },
            offset_db: g(ports::OFFSET),
        }
    }

    /// The control port values of these settings, the inverse of [`Params::from_ports`].
    pub fn to_ports(&self) -> [f32; CONTROL_INS] {
        let mut v = [0.0; CONTROL_INS];
        let mut set = |port: usize, value: f32| v[port - ports::ON] = value;
        set(ports::ON, if self.on { 1.0 } else { 0.0 });
        set(ports::VOICING, self.voicing.index() as f32);
        set(ports::TUBE, f32::from(self.knobs.tube));
        set(ports::NUMBER, self.knobs.number as f32);
        set(ports::AMOUNT, self.knobs.amount_db);
        set(ports::EVEN, self.knobs.even);
        set(ports::WARMTH, self.knobs.warmth);
        set(ports::SAG, self.knobs.sag);
        set(ports::ZOUT, self.knobs.zout);
        set(ports::ZLOAD, self.load.rating_ohm);
        set(ports::RES_HZ, self.load.res_hz);
        set(ports::PEAK, self.load.peak);
        set(ports::GRID, self.imperfections.grid);
        set(ports::HEAT, self.imperfections.heat);
        set(ports::MISMATCH, self.imperfections.mismatch);
        set(ports::DRIFT, self.imperfections.drift);
        set(ports::NOISE, self.imperfections.noise);
        set(ports::OFFSET, self.offset_db);
        set(ports::T_SAG_ATT, self.knobs.tuning.sag_att_ms);
        set(ports::T_SAG_REL, self.knobs.tuning.sag_rel_ms);
        set(ports::T_GRID, self.knobs.tuning.grid_ms);
        set(ports::T_HEAT, self.knobs.tuning.heat_s);
        set(ports::T_BIAS, self.knobs.tuning.bias_offset);
        v
    }

    /// These settings with control port `port` (its index in the table) holding `value`, taken as
    /// it is; every other value stays.
    pub fn with_port(&self, port: usize, value: f32) -> Params {
        let mut v = self.to_ports();
        v[port - ports::ON] = value;
        Params::read(|port| v[port - ports::ON])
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
