// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Named starting points for the voicings and the headphone load.

use crate::params::{Load, Params, Voicing, VoicingKnobs};

/// The headroom reserve in dB the chain leaves for the stage: with the input peaking at most this
/// far under full scale (and the drive at or above the chain's own level), the output stays under
/// full scale. It is [`BLOOM_MAX_DB`](crate::load::BLOOM_MAX_DB) plus 1.5 dB: the floor is the
/// headphone load itself, a low square into a resonance peaks the bloom plus 0.5 to 1.0 dB over its
/// input on every voicing. It holds, on a fresh stage per signal, over every voicing, tube, knob
/// corner, amount, load (the bloom held at its cap), resonance, offset of 0 to +40 dB and input
/// shape the output-peak tests sweep (low squares from 5 to 60 Hz and the load's resonance tone
/// included), with at least 0.25 dB to spare.
pub const RESERVE_DB: f32 = 4.5;

/// A named preset: two voicing presets and three load presets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Preset {
    /// A modern OTL voicing.
    ModernOtl,
    /// A classic OTL voicing.
    ClassicOtl,
    /// A 300 ohm dynamic headphone.
    Load300Dynamic,
    /// A 32 ohm dynamic headphone.
    Load32Dynamic,
    /// A planar headphone.
    LoadPlanar,
}

/// The knobs a voicing starts with. The output impedance is the middle of the voicing's own range
/// (OTL 25 to 120, Hybrid under 1, SET 16 to 38, push-pull 2 to 16).
pub fn stock(voicing: Voicing) -> VoicingKnobs {
    let base = Params::default().knobs;
    match voicing {
        Voicing::Otl => VoicingKnobs {
            sag: 15.0,
            zout: 30.0,
            ..base
        },
        Voicing::Hybrid => VoicingKnobs {
            sag: 10.0,
            zout: 0.5,
            ..base
        },
        Voicing::Set => VoicingKnobs {
            warmth: 40.0,
            sag: 30.0,
            zout: 27.0,
            ..base
        },
        Voicing::PushPull => VoicingKnobs {
            warmth: 10.0,
            sag: 25.0,
            zout: 8.0,
            ..base
        },
    }
}

/// The voicing and knobs a voicing preset names; `None` for a load preset.
///
/// Modern OTL is the OTL stock: 6N1P into 6N6P, an output impedance of 30 ohm, Amount 0, no
/// warmth, light sag. Classic OTL is 12AU7 into 6080 at 120 ohm with some warmth and more sag; its
/// tube pair's own calibration row already puts the second harmonic near -40 dB at Amount 0.
pub fn voicing_preset(p: Preset) -> Option<(Voicing, VoicingKnobs)> {
    match p {
        Preset::ModernOtl => Some((Voicing::Otl, stock(Voicing::Otl))),
        Preset::ClassicOtl => Some((
            Voicing::Otl,
            VoicingKnobs {
                tube: 2,
                warmth: 35.0,
                sag: 45.0,
                zout: 120.0,
                ..stock(Voicing::Otl)
            },
        )),
        _ => None,
    }
}

/// The load a load preset names; `None` for a voicing preset.
pub fn load_preset(p: Preset) -> Option<Load> {
    match p {
        Preset::Load300Dynamic => Some(Load {
            rating_ohm: 300.0,
            res_hz: 70.0,
            peak: 3.0,
        }),
        Preset::Load32Dynamic => Some(Load {
            rating_ohm: 32.0,
            res_hz: 100.0,
            peak: 1.5,
        }),
        Preset::LoadPlanar => Some(Load {
            rating_ohm: 32.0,
            res_hz: 70.0,
            peak: 1.0,
        }),
        _ => None,
    }
}
