// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The deterministic generator behind the tube number: PCG32 (XSH RR 64/32), integer maths only,
//! so a seed gives the same bits on every architecture.

const MULT: u64 = 6_364_136_223_846_793_005;

/// A PCG32 generator.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rng {
    state: u64,
    inc: u64,
}

/// The splitmix64 finaliser: a fixed integer mix of one 64-bit value.
fn mix(mut z: u64) -> u64 {
    z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

impl Rng {
    /// A generator for `seed`: PCG32's own seeding with the initial state `seed` and the stream
    /// selector `mix(seed)` (splitmix64 of the seed), so nearby seeds give unrelated streams.
    pub fn new(seed: u64) -> Rng {
        Rng::with_stream(seed, mix(seed))
    }

    /// The published `pcg32_srandom_r(initstate, initseq)`: the state starts at 0 and the
    /// increment is `(initseq << 1) | 1`; one step, add `initstate`, one step.
    pub fn with_stream(initstate: u64, initseq: u64) -> Rng {
        let mut r = Rng {
            state: 0,
            inc: (initseq << 1) | 1,
        };
        r.next_u32();
        r.state = r.state.wrapping_add(initstate);
        r.next_u32();
        r
    }

    /// The next 32 random bits.
    pub fn next_u32(&mut self) -> u32 {
        let old = self.state;
        self.state = old.wrapping_mul(MULT).wrapping_add(self.inc);
        let xorshifted = (((old >> 18) ^ old) >> 27) as u32;
        let rot = (old >> 59) as u32;
        xorshifted.rotate_right(rot)
    }

    /// The next value in `[0, 1)`: the top 24 bits over 2^24, exact in `f32`.
    pub fn next_f32(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 * (1.0 / 16_777_216.0)
    }
}
