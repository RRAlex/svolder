// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The noise floor.

/// The hiss at 100 percent, as an RMS level in dBFS within 20 Hz to 20 kHz.
const HISS_DBFS: f64 = -90.0;

/// The hum at 100 percent (the three lines together), as an RMS level in dBFS.
const HUM_DBFS: f64 = -84.0;

/// The mains frequency whose hum is imitated, in Hz.
const HUM_HZ: f64 = 60.0;

/// The 2nd and 3rd harmonic of the hum relative to its fundamental, in amplitude.
const HUM_H2: f64 = 0.5;
const HUM_H3: f64 = 0.25;

/// The most rows of the pink generator.
const MAX_ROWS: usize = 16;

/// The number of rows at 48 kHz: the hiss's 1/f slope then reaches down to about 6 Hz. Each
/// doubling of the rate adds a row, so the slope covers the same frequencies at every rate.
const ROWS_AT_48K: i32 = 12;

/// The band the hiss level is stated in, in Hz.
const BAND_LO_HZ: f64 = 20.0;
const BAND_HI_HZ: f64 = 20_000.0;

/// The share of the hiss's power that is white; the rest is 1/f.
const WHITE_SHARE: f64 = 0.5;

/// A xorshift32 generator: a few shifts, no allocation, never zero.
struct Xorshift(u32);

impl Xorshift {
    /// A generator from `seed`, passed through a mixing step so that nearby seeds differ.
    fn new(seed: u32) -> Xorshift {
        let mut z = u64::from(seed).wrapping_add(0x9E37_79B9_7F4A_7C15);
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        let v = (z >> 32) as u32 ^ z as u32;
        Xorshift(if v == 0 { 0x2545_F491 } else { v })
    }

    /// The next value, uniform in -1 to 1.
    #[inline]
    fn next(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x as i32) as f32 * (1.0 / 2_147_483_648.0)
    }
}

/// One channel's 1/f source, after Voss and McCartney: row `k` is renewed every `2^(k+1)`
/// samples, so the sum has equal power per octave.
struct Pink {
    rows: [f32; MAX_ROWS],
    sum: f32,
    used: usize,
}

impl Pink {
    /// A source of `used` rows (at most [`MAX_ROWS`]).
    fn new(used: usize, rng: &mut Xorshift) -> Pink {
        let mut rows = [0.0; MAX_ROWS];
        let mut sum = 0.0;
        for r in &mut rows[..used] {
            *r = rng.next();
            sum += *r;
        }
        Pink { rows, sum, used }
    }

    /// The next sample for the sample counter `n` (the row to renew is the counter's lowest set
    /// bit; a counter whose bit lies past the last row renews none).
    #[inline]
    fn next(&mut self, n: u32, rng: &mut Xorshift) -> f32 {
        let k = n.trailing_zeros() as usize;
        if k < self.used {
            let new = rng.next();
            self.sum += new - self.rows[k];
            self.rows[k] = new;
        }
        self.sum
    }
}

/// The noise floor of an old amp: hiss (white plus 1/f, independent in the two channels) and 60 Hz
/// hum with its 2nd and 3rd harmonics (the same in both). At 100 percent the hiss is -90 dBFS
/// RMS within 20 Hz to 20 kHz at every rate and the hum -84 dBFS RMS; the amount scales both
/// linearly in amplitude.
///
/// The floor owns its generator, seeded from the seed it is given, so the same seed gives the
/// same samples. At 0 percent `add` returns before it touches the generator or the sample.
pub struct Floor {
    seed: u32,
    rate_hz: u32,
    rng: Xorshift,
    pink: [Pink; 2],
    counter: u32,
    // The hum's fundamental as a unit phasor, and the rotation per sample.
    hc: f64,
    hs: f64,
    rc: f64,
    rs: f64,
    white_gain: f32,
    pink_gain: f32,
    hum_gain: f64,
}

impl Floor {
    /// A floor seeded by `seed` for `rate_hz`.
    pub fn new(seed: u32, rate_hz: u32) -> Floor {
        let rate_hz = rate_hz.clamp(8_000, 1_000_000);
        let rate = f64::from(rate_hz);
        let mut rng = Xorshift::new(seed);
        let rows = (ROWS_AT_48K + libm::round(libm::log2(rate / 48_000.0)) as i32)
            .clamp(4, MAX_ROWS as i32) as usize;
        let pink = [Pink::new(rows, &mut rng), Pink::new(rows, &mut rng)];
        // The hum starts at a phase the seed picks.
        let phase = core::f64::consts::TAU * f64::from(rng.next() * 0.5 + 0.5);
        let step = core::f64::consts::TAU * HUM_HZ / rate;
        let amp = |dbfs: f64| libm::pow(10.0, dbfs / 20.0);
        // The share of each part's power that lies in the band the level is stated in: a white
        // part spreads evenly up to Nyquist, a 1/f part evenly per octave over its `rows` octaves.
        let nyquist = 0.5 * rate;
        let hi = BAND_HI_HZ.min(nyquist);
        let white_in_band = (hi - BAND_LO_HZ) / nyquist;
        let pink_in_band =
            (libm::log(hi / BAND_LO_HZ) / (rows as f64 * core::f64::consts::LN_2)).min(1.0);
        // Uniform in -1..1 has a variance of 1/3; the pink sum of `rows` rows rows/3.
        let hiss = amp(HISS_DBFS);
        let white_gain = hiss * libm::sqrt(3.0 * WHITE_SHARE / white_in_band);
        let pink_gain = hiss * libm::sqrt((1.0 - WHITE_SHARE) * 3.0 / (rows as f64 * pink_in_band));
        // Mean square of the three lines at fundamental amplitude 1.
        let lines = (1.0 + HUM_H2 * HUM_H2 + HUM_H3 * HUM_H3) / 2.0;
        Floor {
            seed,
            rate_hz,
            rng,
            pink,
            counter: 0,
            hc: libm::cos(phase),
            hs: libm::sin(phase),
            rc: libm::cos(step),
            rs: libm::sin(step),
            white_gain: white_gain as f32,
            pink_gain: pink_gain as f32,
            hum_gain: amp(HUM_DBFS) / libm::sqrt(lines),
        }
    }

    /// Back to the start of the seed's sequence.
    pub fn reset(&mut self) {
        *self = Floor::new(self.seed, self.rate_hz);
    }

    /// Add the floor at `pct` percent (0 to 100; a non-finite value is 0) to one stereo sample.
    #[inline]
    pub fn add(&mut self, pct: f32, l: &mut f32, r: &mut f32) {
        if pct.is_nan() || pct <= 0.0 {
            return;
        }
        let g = pct.min(100.0) * 0.01;
        self.counter = self.counter.wrapping_add(1);
        let n = self.counter;
        // The fundamental's phasor turns by one step; a Newton step keeps its length at 1.
        let (c, s) = (
            self.hc * self.rc - self.hs * self.rs,
            self.hs * self.rc + self.hc * self.rs,
        );
        let norm = 0.5 * (3.0 - (c * c + s * s));
        self.hc = c * norm;
        self.hs = s * norm;
        let (s2, c2) = (
            2.0 * self.hs * self.hc,
            self.hc * self.hc - self.hs * self.hs,
        );
        let s3 = s2 * self.hc + c2 * self.hs;
        let hum = (self.hum_gain * (self.hs + HUM_H2 * s2 + HUM_H3 * s3)) as f32;
        let wl = self.rng.next() * self.white_gain;
        let wr = self.rng.next() * self.white_gain;
        let pl = self.pink[0].next(n, &mut self.rng) * self.pink_gain;
        let pr = self.pink[1].next(n, &mut self.rng) * self.pink_gain;
        *l += g * (wl + pl + hum);
        *r += g * (wr + pr + hum);
    }
}
