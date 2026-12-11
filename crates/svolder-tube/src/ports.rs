// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The plugin's port table: the single list of names, ranges and defaults.
//!
//! The first four ports are audio, the next [`CONTROL_INS`] are control inputs (the stage's
//! settings, in the order [`crate::params::Params::from_ports`] reads them), and the last is the
//! `latency` control output.
//!
//! LADSPA default hints can only express some defaults (0, 1, the minimum, the maximum,
//! low/middle/high, 100 and 440), and several defaults here (sag 20, zout 30, zload 300, res_hz 70)
//! are none of those, so a host must set every control port explicitly.

/// What a port carries and which way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PortKind {
    /// An audio input.
    AudioIn,
    /// An audio output.
    AudioOut,
    /// A control input (a setting).
    ControlIn,
    /// A control output (a reading).
    ControlOut,
}

/// One port: its name, kind, range, default and how its value is read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PortSpec {
    /// The port's name, unique in the table.
    pub name: &'static str,
    /// The kind of port.
    pub kind: PortKind,
    /// The lowest value.
    pub min: f32,
    /// The highest value.
    pub max: f32,
    /// The value a fresh stage starts with.
    pub default: f32,
    /// Whether the value is a whole number.
    pub integer: bool,
    /// Whether the value is an on/off switch: above 0 reads as on, anything else as off. A toggled
    /// port takes no other hint (not integer, no bounds beyond 0 and 1).
    pub toggled: bool,
}

/// The number of control input ports (indices [`ON`] to [`T_BIAS`]).
pub const CONTROL_INS: usize = 23;
/// The number of ports.
pub const PORT_COUNT: usize = 28;

/// Audio input, left.
pub const IN_L: usize = 0;
/// Audio input, right.
pub const IN_R: usize = 1;
/// Audio output, left.
pub const OUT_L: usize = 2;
/// Audio output, right.
pub const OUT_R: usize = 3;
/// The stage's on/off switch.
pub const ON: usize = 4;
/// The voicing: 0 OTL, 1 Hybrid, 2 SET, 3 Push-pull.
pub const VOICING: usize = 5;
/// Which tube of the voicing: 0 stock, 1 and 2 the alternatives.
pub const TUBE: usize = 6;
/// The tube number, the seed of the imperfections.
pub const NUMBER: usize = 7;
/// The drive in dB.
pub const AMOUNT: usize = 8;
/// The even-harmonic share, 0 to 100.
pub const EVEN: usize = 9;
/// The warmth, 0 to 100.
pub const WARMTH: usize = 10;
/// The supply sag, 0 to 100.
pub const SAG: usize = 11;
/// The source's output impedance in ohms.
pub const ZOUT: usize = 12;
/// The headphone's rated impedance in ohms.
pub const ZLOAD: usize = 13;
/// The headphone's resonance in Hz.
pub const RES_HZ: usize = 14;
/// The headphone's peak impedance as a multiple of its rating.
pub const PEAK: usize = 15;
/// Grid memory, 0 to 100 percent of the realistic figure.
pub const GRID: usize = 16;
/// Heat, 0 to 100 percent.
pub const HEAT: usize = 17;
/// Channel mismatch, 0 to 100 percent.
pub const MISMATCH: usize = 18;
/// Drift, 0 to 100 percent.
pub const DRIFT: usize = 19;
/// The noise floor, 0 to 100 percent.
pub const NOISE: usize = 20;
/// The input offset in dB.
pub const OFFSET: usize = 21;
/// Raw constant: sag attack in ms (0 is the voicing's own).
pub const T_SAG_ATT: usize = 22;
/// Raw constant: sag release in ms (0 is the voicing's own).
pub const T_SAG_REL: usize = 23;
/// Raw constant: grid recovery in ms (0 is the voicing's own).
pub const T_GRID: usize = 24;
/// Raw constant: heat time in seconds (0 is the voicing's own).
pub const T_HEAT: usize = 25;
/// Raw constant: bias offset, -1 to 1.
pub const T_BIAS: usize = 26;
/// The stage's latency in host samples (an output).
pub const LATENCY: usize = 27;

const fn audio(name: &'static str, kind: PortKind) -> PortSpec {
    PortSpec {
        name,
        kind,
        min: -1.0,
        max: 1.0,
        default: 0.0,
        integer: false,
        toggled: false,
    }
}

const fn ctl(name: &'static str, min: f32, max: f32, default: f32) -> PortSpec {
    PortSpec {
        name,
        kind: PortKind::ControlIn,
        min,
        max,
        default,
        integer: false,
        toggled: false,
    }
}

const fn int(name: &'static str, min: f32, max: f32, default: f32) -> PortSpec {
    PortSpec {
        integer: true,
        ..ctl(name, min, max, default)
    }
}

/// Every port, in index order.
pub const PORTS: [PortSpec; PORT_COUNT] = [
    audio("in_l", PortKind::AudioIn),
    audio("in_r", PortKind::AudioIn),
    audio("out_l", PortKind::AudioOut),
    audio("out_r", PortKind::AudioOut),
    PortSpec {
        toggled: true,
        ..ctl("on", 0.0, 1.0, 0.0)
    },
    int("voicing", 0.0, 3.0, 0.0),
    int("tube", 0.0, 2.0, 0.0),
    int("number", 0.0, 65535.0, 1.0),
    ctl("amount", -20.0, 30.0, 0.0),
    ctl("even", 0.0, 100.0, 50.0),
    ctl("warmth", 0.0, 100.0, 0.0),
    ctl("sag", 0.0, 100.0, 20.0),
    ctl("zout", 0.1, 200.0, 30.0),
    ctl("zload", 4.0, 1000.0, 300.0),
    ctl("res_hz", 20.0, 200.0, 70.0),
    ctl("peak", 1.0, 3.0, 1.5),
    ctl("grid", 0.0, 100.0, 100.0),
    ctl("heat", 0.0, 100.0, 100.0),
    ctl("mismatch", 0.0, 100.0, 100.0),
    ctl("drift", 0.0, 100.0, 100.0),
    ctl("noise", 0.0, 100.0, 0.0),
    ctl("offset", -60.0, 40.0, 0.0),
    ctl("t_sag_att", 0.0, 1000.0, 0.0),
    ctl("t_sag_rel", 0.0, 10000.0, 0.0),
    ctl("t_grid", 0.0, 10000.0, 0.0),
    ctl("t_heat", 0.0, 600.0, 0.0),
    ctl("t_bias", -1.0, 1.0, 0.0),
    PortSpec {
        kind: PortKind::ControlOut,
        min: 0.0,
        max: 4096.0,
        ..audio("latency", PortKind::ControlOut)
    },
];

/// The table entry of control input `i` (0 is `on`, [`CONTROL_INS`]` - 1` is `t_bias`).
pub const fn control(i: usize) -> &'static PortSpec {
    &PORTS[ON + i]
}

/// The value a control input takes in place of anything unusable: a non-finite value gives the
/// default; a toggled port reads 1 above 0 and 0 otherwise; anything else is clamped into the range
/// and, for a whole-number port, rounded.
pub fn sanitize(spec: &PortSpec, v: f32) -> f32 {
    if !v.is_finite() {
        return spec.default;
    }
    if spec.toggled {
        return if v > 0.0 { 1.0 } else { 0.0 };
    }
    let v = v.max(spec.min).min(spec.max);
    if spec.integer {
        libm::roundf(v).max(spec.min).min(spec.max)
    } else {
        v
    }
}
