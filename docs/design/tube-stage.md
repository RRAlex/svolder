# The tube stage

The stage (`crates/svolder-tube`, `no_std`, no allocation) models a headphone amplifier's tubes. It
runs inside the LADSPA plugin (`svolder-tube-ladspa`, wrapped by `svolder-tube-so`) in the host's
filter chain. The shim calls `Stage::set` with the ports at the top of every run, then
`Stage::process` in place.

## Purpose and limits

The stage is a tube colour the listener switches on and shapes, in the computer-side chain before
the DAC. It reproduces what an amp family does to the sound, not any one amp: no real tube meets a
real headphone, so the headphone it drives is a free choice (a 300 ohm load can play on a 32 ohm
planar). It has no circuit simulation, no per-device or per-output settings (it is global, like the
EQ and crossfeed) and no headphone database: the load is three knobs and a few presets. Rates
above 384 kHz refuse the stage; a node already in the graph passes the sound through there (the
chain page).

Failures the design rules out, each with a test that fails on a broken build:

- harsh or aliased sound: harmonics folding back as hiss or grit at any rate to 384 kHz
  (`aliasing.rs`);
- a level jump at switch-on, a voicing change or a knob turn (`calibration.rs`, `glides.rs`);
- a click, a dropout or an xrun, and any allocation or lock in the audio callback (`glides.rs`,
  `rt_safety.rs`);
- clipping the listener did not ask for (the reserve below, `rt_safety.rs`);
- a different chain for a listener who never switches it on, whose bit-exact bypass checks stay as
  they are (the chain page);
- a plugin that fails to load taking the EQ down (the chain page, host-e2e);
- a random sound that cannot be repeated: the same settings and tube number give the same samples,
  bit for bit (`determinism.rs`).

## Why blocks

Each voicing is a short chain of blocks, each knob drives one or two named blocks, and the tests
measure the exact harmonics a test tone gets. It is cheap, predictable and testable by numbers. It
approximates the effects that depend on frequency and level at once, and a block can be swapped for
a circuit model without changing a knob. Two other routes are not taken. A circuit simulation (wave
digital filter or DK method) needs schematics that are not public, so the circuits would be
invented; it costs several times the CPU and cannot be tested by exact numbers. Loading a
third-party plugin needs an install on the listener's machine and puts the quality out of reach.

## Chain

Per channel: input offset and Amount gain, oversampler up (factor 8 up to 48 kHz, 4 up to 96 kHz, 2
up to 192 kHz, 1 above), the triode curve with second-order antiderivative antialiasing (ADAA2),
oversampler down, makeup and heat gain, the DC blocker, warmth, the SET transformer (SET only), the
offset's inverse, the load filter. The imperfections (supply `Mod`, per-channel `Perturb`, noise)
sit around the curve; noise comes last.

- The DC blocker (5 Hz) acts only on the curve's departure from its own odd part. `lin` is the odd
  part of the curve at the host rate, `(f(x) - f(-x)) / 2` at the driven input, through two one-pole
  low-passes at 400 Hz, delayed by the latency; `wc` is the oversampled path's output. The blocker's
  input is `x = P(wc) - lin`, where `P` is the same two 400 Hz poles run on `wc`, and the output is
  `w = wc - x + dc(x)`: where the stage is linear `x` is 0 and `w = wc`, so the response is flat
  against the bypass (within 0.02 dB from 10 to 300 Hz at Amount -20, `calibration.rs`; the form
  `lin + dc(wc - lin)` would keep the poles' 0.8 ms delay in `wc - lin` and dip the bass by 0.2 dB).
  The odd part passes untouched, so a clean low square is not tilted (a first-order high-pass over
  the whole signal would lift a low square's reversal by up to 2x). Only the odd part's slow part
  reaches the output, so its unantialiased evaluation folds nothing audible (the alias table below).
  The curve's own DC (the rectified mean of an asymmetric curve) is in `x` and is blocked. A DC
  level at the input is the input's own and passes: a step settles to a constant, not to zero.
- The offset's inverse (`gpost`) is applied after warmth and the transformer: the SET transformer's
  knee sees the recording's level whatever the offset, so its colour follows the recording, not the
  volume knob. Makeup and heat stay before the blocker, so what it remembers is in output units; the
  stage reads the offset at 0 or more (the host clamps it too), so the inverse after it never
  amplifies the memory.

- Latency is the oversampler's delay in host samples (`latency_for`: 117 at 44.1 kHz, 71 at 48 kHz,
  27 at 88.2 and 96 kHz, 17 at 176.4 and 192 kHz, 1 at 384 kHz). ADAA2 delays the curve by one
  oversampled sample, which is a whole host sample only at 384 kHz and is rounded into `latency_for`
  there (below it the oversampler's delay does not count it: up to half a host sample at 192 kHz,
  left out). Off is the input delayed by the same latency, bit for bit.
- Silence in gives exact zeros out with the noise at 0: ADAA2 is fed `(u+b)/h`, holds the curve's
  value when three equal samples arrive, and the curve's value at rest is subtracted. After music
  the OTL at Amount +10 reaches exact zeros about 13 s into silence (below 1e-29 before that, never
  subnormal); the other voicings in under 2 s.
- Inputs are sanitised: a 16-sample sub-block with a non-finite sample outputs zeros, and the first
  one in a `process` call runs `Stage::clear_signal`: every voice (oversampler, ADAA, DC blocker,
  filters), the supply, drift, noise generator and delay lines cleared, the glides snapped to their
  targets, both tables and their calibration kept (`reset` rebuilds everything and belongs to
  activation). A 1024-sample run with a NaN every 7 samples costs 44 us against 580-730 us clean;
  silence follows with exact zeros at once.

## Two prepared paths

A structural knob (voicing, tube, even, bias offset, and on) takes a few blocks, each of bounded
cost, and the latest change wins (a newer one restarts it; `determinism.rs` changes tube twice, five
blocks apart):

1. the fill: a resumable `triode::Fill` stepped 36 points per ms of audio (a 16-sample sub-block at
   48 kHz takes 12; an OTL or push-pull point evaluates the chain twice, for the mirror), into the
   path that is not live;
2. the drive search: `triode::DriveSearch`, the same walk and 32 bisections as `drive_for_h2`, 9
   evaluations per ms of audio (about 110 in all, 2 us each), with the same bits as `base_drive`
   whatever the split;
3. the final calibration (the makeup, `level_match`) in one block;
4. the warm-up: the new path runs over the last 160 input samples (2 per sample of audio, so it
   gains on the music), discarding the output, so its filters hold the music it joins;
5. the 20 ms raised-cosine crossfade from the live path to it (on and off crossfade to the delayed
   input).

Cost at 48 kHz, 64-sample blocks (`tests/timing.rs`, the call that sets the change included, quiet
machine): the worst block of a change is 127 us (voicing; 115 to 121 us for even, tube and bias, 74
us for on and off), the DSP of the live path and of the crossfade's two paths included, against the
133 us target (10 percent of the block) and the 300 us test bound that tolerates load. A change
settles in 111 to 112 blocks of 64 (149 ms: the fill 114 ms, the search 12, the warm-up, the fade
20); on and off settle in 18 blocks (24 ms). The fill runs at 36 points per ms of audio because an
OTL and a push-pull point evaluate the chain twice (the mirror below).

## Glides (one-pole, per 16-sample block)

| Knob | Time |
|---|---|
| Amount | 16 ms (its makeup after the curve is delayed by the latency) |
| Warmth, sag | 40 ms |
| Offset | 25 ms (its inverse after the curve is delayed by the latency) |
| Zout, rating, resonance, peak | 80 ms (log domain) |
| Imperfections, per-tube gain and bias | 50 ms |
| Structural crossfade | 20 ms |

Proofs (`tests/glides.rs`): every knob from minimum to maximum mid-sine at 100 Hz and 997 Hz, a
dragged Amount (a change every 64 samples), every voicing pair, and on-off-on keep the largest step
within 1.2 times the steady signal's; worst measured 1.13 times (Amount down at 100 Hz); the offset
runs the port's whole range (-60 to +40; the stage reads it at 0 or more). The fade RMS is within
0.13 dB of both ends. A jump of Amount (30 to -20, 30 to 0 and 0 to 30) on a 997 Hz sine at
-`RESERVE_DB` peaks within 0.5 dB of the louder end at 44.1 and 48 kHz on every voicing (0.33 dB
measured, SET): a sample leaves the oversampler under the makeup of the drive it went in with, or a
drop of 50 dB would play it up to 7 dB louder than either end.

## Voicings and knobs

| Voicing | Models | Output ohm | Stock tube | Alternatives |
|---|---|---|---|---|
| OTL | tubes drive the headphones: high output impedance, mostly H2 | 25-120 | 6N1P into 6N6P | 6922 into 6N6P; 12AU7 into 6080 |
| Hybrid | tube gain stage into a solid-state output: under 1 ohm, a small steady H2 | 0.1-1 | 6SN7 | 6N1P; 12AU7 |
| SET | single-ended with an output transformer: strong H2, softened top, thick bass when loud | 16-38 | 300B | 2A3; EL34 triode-wired |
| Push-pull | a tube pair: H2 cancelled, H3-led, tighter | 2-16 | EL34 triode-wired pair | KT88 pair; 6AS7 pair |

The push-pull range is a choice: no data fixes it. Each voicing keeps its own values, so a switch
and back keeps what was tuned. The load and the imperfections are shared by all voicings.

- Amount is the drive in dB against the voicing's calibration point: -20 is cleaner than the real
  amp, 0 "as measured", +30 exaggerated; the screens label the ends so.
- Even/odd is the H2/H3 balance: it moves the bias (more of it is more H2 against H3). Push-pull's
  blend of two opposed halves is fixed at 1, so its H2 stays cancelled and the knob shapes the odd
  harmonics. Warmth softens the top and thickens the SET's bass. Sag is how far loud passages
  squeeze and recover. Tube picks the type (rolling), Output ohm the amp's own impedance.
- The load is a rating (4 to 1000 ohm; the terminal's arrows step 16 to 600), a resonance and a peak
  of 1x to 3x the rating (1x is flat, a planar). One shared load meets each voicing's own output
  ohm, so a Hybrid under 1 ohm is near-silent there, as in life. The rating also scales the
  harmonics: a low load makes an OTL work harder (the load drive below).

## Imperfections

Strengths run 0 to 100 percent, 100 being the realistic figure: channel mismatch of 1 to 3 percent,
a slow gain drift of up to 0.2 dB per channel over minutes, grid-current memory (a loud peak shifts
the bias, which settles) and heat (sustained loudness shifts gain and bias slowly). All four default
to 100. Noise defaults to 0; at 100 it is an old amp's hiss (about -90 dBFS) and 60 Hz hum (about
-84 dBFS, with its 2nd and 3rd harmonics). Sag is the supply's: left and right share one. The tube
number seeds a small PRNG, so a number always sounds the same and a roll is a new tube of the type;
mismatch and drift perturb each channel's gain and bias from it. Microphonics and warm-up are not
modelled: they are inaudible on modern amps.

## Tube types

Each type's triode curve is the published Koren form of the plate-current equation, implemented
here, with parameters (mu, ex, kg1, kp, kvb) fitted here by Levenberg-Marquardt to datasheet
operating points (plate current, plate resistance, transconductance). No third-party model file or
number is used, because their licences are unclear for GPL code. The data are in
`crates/svolder-tube/data/tubes.toml`; `make tube-fit` regenerates `tubes_fitted.rs` and
`make tube-fit-check` fails when a rerun differs. Each fit records its error, and mu is within 10
percent of the datasheet's for every type but 6N6P, whose sheet contradicts itself
(`tests/tubes.rs`).

## Calibration (Amount 0, the same at 44.1, 48, 96, 192 and 384 kHz within 0.1 dB; left channel)

The rows are dBc: a harmonic's level against the fundamental, at the reference tone (997 Hz, -12
dBFS), as the amps' own figures are (0.157 percent THD+N is -56 dB; "tube under 0.004 percent" is
-88 dB; "at least 1 percent" is -40 dB). The sources are published measurements of a modern OTL (H2
about -56 dB, H3 about -82 dB, at 1 V into 300 ohm), of a hybrid in tube mode and of a classic OTL;
the reference level stands for 1 V into the headphones. No published headphone-amp spectrum for a
SET or a push-pull is known, so those rows are the estimates below. `voicing::target_h2_dbc` holds
the H2 rows (push-pull has none: it runs at `PUSH_PULL_DRIVE`); the search reads absolute peak
levels, so it adds `REF_DBFS` (-12) to a row, and `triode::drive_for_h2`'s `h2_dbfs` is an
absolute level, never a row.

| Voicing / tube | H2 dBc | H3 dBc | Row |
|---|---|---|---|
| OTL tube 0 / 1 | -55.9 | -82.2 / -81.9 | H2 -56; H3 -82 |
| OTL tube 2 (6080) | -40.0 | -68.9 | H2 -40 |
| Hybrid tube 0 / 1 / 2 | -90.0 | -118.4 / -120.5 / -114.2 | THD under -88, H2-led |
| SET tube 0 / 1 / 2 | -39.8 / -39.9 / -39.9 | -61.5 / -73.4 / -85.3 | H2 -35 to -45, H2-led |
| Push-pull | below -146 | -55.9 / -60.4 / -59.0 | H3-led, H2 20 dB under |

The SET and push-pull rows are shape rows, estimates that ship untuned; the OTL, 6080 and Hybrid
rows hold within 2 dB. An OTL's output pair is push-pull, so half of the curve's mirror is blended
into its table, `(f - mid) - p/2 ((f - mid) + (back - mid))` with `p = 0.5` (`voicing::mirror_for`;
a push-pull stage is `p = 1`, the single-ended voicings `p = 0`): the third harmonic then sits on
its -82 dBc row on tubes 0 and 1, at no cost per sample (the table is built that way). The fill
costs two chain evaluations a point.

- Hybrid keeps a share of the tube's curve (0.0125 at Amount 0) and passes the rest of the signal
  through a smooth limiter that holds at 8 units, well inside the table (16), so the curve never
  ends in a corner: `lin + share * (tube - lin)`, evaluated per sample from two tables
  (`voicing::Curve`). The share grows geometrically from 0.0125 at Amount 0 to 0.1 at +30 (below 0
  it stays at 0.0125). H2+H3 at Amount -20/-10/0/+10/+20/+30: -108/-99/-90/-74/-58/-38 dBc (rising
  by 8 dB or more at every step); at +30 the output peak still rises from -12.2 to -1.1 dBFS as the
  input goes from -12 to 0 (no brickwall), and the top of the knob is third-led from the limiter. A
  pure tube curve cannot make H2 -90 dBc at the output: the table's kink floor and the mismatch bias
  flip H2 by 6 dB.
- The `even` knob is centred per tube choice (OTL 0.10 / 0.72 / 0.60, SET 0.85 and 0.80, others 0.5)
  so 50 is each choice's own balance; it rises monotonically on OTL tubes 0, 1 and SET 0, 1. The
  6080 pair is at 0.60, not at 1.0: its row is reached at any centre (the drive follows), and a
  centre at the end of its range would leave the knob's upper half nothing to add. Its third is
  about -69 dBc at 0.60; this pair's row has no third-harmonic target. OTL tube 1 at `even` 0
  reaches its row too and plays at the matched level; the fallback drive (1.5) is for a corner no
  drive reaches, which no setting hits (a unit test runs a flat table into it).
- Load drive is `(300 / rating)^exponent` (OTL 0.18, Hybrid 0.008, SET 0.05, push-pull 0.04): an
  OTL's H2 rises 3.5 dB from 300 ohm to 32 ohm, a Hybrid's 0.1 dB.

## Level match

The match is a static gain per setting, not an automatic gain control: that would pump.
Makeup is computed per setting (never per sample) from the table at the reference (997 Hz, -12 dBFS)
with the reference sag headroom and bias, and the warmth response weighted over the first 24
harmonics, so on and off play at the same level for every voicing, tube, Amount, warmth and load.
Worst error measured: -0.065 dB (SET tube 0, Amount 30, load preset 1). A Hybrid's makeup follows
its share as Amount moves it. It is recomputed when Amount, sag, warmth or load move.

## SET transformer and warmth

Warmth scales the transformer's added part: `w += warmth/100 * (T(w) - w)`, so warmth 0 is no
transformer and 100 the full one. The transformer's saturation is a gain that never exceeds 1: a
second-order low-pass at 80 Hz finds the band `low`, `g = sat(low) / low` (1 inside the knees, +0.2
and -0.35), and `T(x) = x + dc(x (g - 1))`: a saturated core passes less, never more, and the added
part never exceeds the input (clipping the band and adding the difference back would reverse a
low square driven far past the knee at up to twice its level). The colour is the same curve
on a pure bass tone: Set tube 0 at Amount 0 is unchanged (H2 -39.8, H3 -61.5 dBc, the transformer is
inert at -12 dBFS).

## Peak gain, the bloom cap and RESERVE_DB

The headroom is a fixed reserve whenever the node is in the graph, on or off: the chain plays that
much lower; the bloom is capped and the reserve is sized to hold the output, makeup included. So
nothing steps at switch-on, at a voicing change or at a knob turn, the on/off comparison stays fair,
and no limiter is needed: the curve's table stays under 1 at any drive (`triode::fill`), and the
overshoots (the down-filter's ringing, the blocker's transient, the noise) are measured at the
maximum settings and fit inside the reserve. The reserve is a stage cost in the preamp rule (the
chain page).

The load filter's resonance lifts the resonance above its level at 1 kHz by up to 9.5 dB (Peak 3
into 4 ohm behind 200 ohm), and a square at the resonance adds its own overshoot.
`load::BLOOM_MAX_DB` (3.0 dB) caps the bloom: the effective Peak is solved by bisection when the
load is designed, never per sample, and `load::bloom_db` returns the capped figure. Real pairings
stay under the cap only at modest peaks (120 ohm into 300 ohm at 3x blooms 1.81 dB, unchanged; into
32 ohm at 3x the cap acts; a 120 ohm OTL into a 32 ohm headphone at 2x would bloom 4.4 dB and plays
3.0).

The makeup holds the reference level (997 Hz, -12 dBFS), so the chain's headroom is judged at its
ceiling: the reserve covers the output when the input peaks at -`RESERVE_DB` dBFS, and the drive is
never below the chain's own level (the stage reads the offset at 0 or more; "drive follows volume"
only follows the volume down to the chain's level). After the transformer's gain form the floor is
the headphone load itself on every voicing: a low square into a resonance peaks the bloom plus 0.5
to 1.0 dB, so a reserve is the bloom plus about 1 dB. `rt_safety.rs` asserts output peak <= -0.25
dBFS, every case on a fresh stage (a bit copy of the settled stage, so no case carries another's
history), for every voicing and tube; the knobs at their minima, maxima and defaults; Amount -20, 0
and +30; three loads (flat 300 ohm; 4 ohm, Peak 3, Zout 200, the bloom cap's worst; 600 ohm, Peak 3,
Zout 200); resonances 20, 70 and 200 Hz; noise 100 percent; squares, sweeps, impulses and bursts at
input peaks from -60 dBFS in 6 dB steps up to the ceiling; and, at the two highest levels, squares
at 5, 10, 20, 23.3, 40 and 60 Hz and a steady tone at the load's resonance. The suite runs offsets
0, 10, 22.5, 27.5 and +40 at 48 kHz (5 minutes); an `#[ignore]`d full grid (offsets 0 to +40 in 2.5
dB steps, 44.1 and 48 kHz, 33 minutes for the four voicings in parallel) is run by hand. Offsets
below 0 are out of scope. The low-square cases nearest the ceiling (OTL Amount -20 and 0 at 5 Hz; 32
ohm / 70 Hz / Peak 3 / Zout 120 at 23.3 Hz; 8 ohm / 50 Hz / Peak 3 / Zout 40 at 40 Hz) and the
transformer's (SET tube 2, knobs at maximum, Amount -20, 4 ohm / Peak 3 / Zout 200, offset +20, a 60
Hz square at -6 dBFS: -4.62 dBFS) are tests of their own.

Result: `BLOOM_MAX_DB` 3.0 and `RESERVE_DB` 4.5. A reserve of 4.0 leaves 0.22 dB on the suite's
grid, under the 0.25 dB asked for, so 4.5 it is. The full grid at 4.5 keeps 0.71 dB at 44.1 and 48
kHz; the case that sets the margin is SET tube 2, knobs at their maxima, Amount 0, 4 ohm / Peak 3 /
Zout 200, resonance 70 Hz, offset 0, a 60 Hz square at -4.5 dBFS (0.76 dB on the other voicings: a
20 Hz square into a 20 Hz resonance). Reserve and bloom trade one for one: 1 dB less of one allows 1
dB more of the other.

### The exaggerated end compresses: the gain at low levels rises

The curve is compressive, the makeup is set at -12 dBFS, so quiet passages get more gain than the
reference the higher Amount goes. No automatic gain control is added, and the stock rows ship
untuned, so the table is what the untuned rows do. The output/input ratio at -60 dBFS minus the one
at -12 dBFS (997 Hz, stock tube, flat 300 ohm load, noise 0):

| Voicing | Amount 0 | +12 | +30 |
|---|---|---|---|
| OTL | 0.0 dB | 0.0 | 10.0 |
| Hybrid | 0.0 | 0.0 | 0.3 |
| SET | 0.0 | 0.5 | 14.0 |
| Push-pull | 0.0 | 4.4 | 21.3 |

From about Amount +10 dB the curve's limiter is the main nonlinearity and cancels H2 on
near-symmetric tubes (a pushed SET loses its H2); that is part of what ships untuned. This rise
is why the MCP asks before a change that leaves a rise over 6 dB and 0.5 dB over what plays
(`mcp-server.md`).

## Aliasing

Second-order ADAA (`curve::Adaa2`, antiderivative tables F1 and F2 per path; the first-order form
reads F1 too) runs at 352.8 to 384 kHz at every rate (8x at 44.1 and 48, 4x at 96, 2x at 192, 1x at
384). Three samples past the same end of the table return that end's value (F2 grows as the square
of the distance and its divided differences lose precision there). The tests keep -100 dBFS at
Amount +10 and -90 dBFS at +30 (folded components below 20 kHz above 48 kHz), 997 Hz and 10 kHz,
every voicing and tube, after a 2 s lead (the SET sag and the 5 Hz DC blocker take that long to
settle; a shorter lead reads their skirts as folds). Worst folded dBFS at 44.1/48/96/192/384 kHz:
+10 dB: -130.2/-131.1/-150.7/-149.4/-148.9; +30 dB: -107.7/-108.3/-125.9/ -120.6/-127.0 (the odd
part's unantialiased evaluation costs about 10 dB at 44.1 and 48 kHz against ADAA alone).
First-order ADAA read -80 at +30.

## Cost

`Stage::size()` = 301 712 bytes (two paths with their tables, F1 and F2 per path, the shared limiter
table, voices with their odd-part rings and the blocker's second pair of poles, delay lines).
`tube_bench` (`cargo run --release -p svolder-tube --example tube_bench`), ns per stereo sample,
x86_64, best of 5 (machine quiet, load 1.5; 192 kHz holds 241 against the 260 bound, Hybrid the
dearest):

| Rate | OTL | Hybrid | SET | Push-pull |
|---|---|---|---|---|
| 44.1 kHz | 598 | 747 | 624 | 607 |
| 48 kHz | 582 | 728 | 617 | 603 |
| 96 kHz | 292 | 382 | 311 | 294 |
| 192 kHz | 185 | 241 | 205 | 188 |
| 384 kHz | 104 | 136 | 123 | 100 |

A structural change at 48 kHz, 64-sample blocks: 111 blocks, mean 73 us, worst 117 us (see Two
prepared paths); a block lasts 1333 us. The fill steps 36 points per ms of audio, the search 9
evaluations. The CPU bound is 260 ns per stereo sample at 192 kHz (5 percent of one x86_64
core); the figures are x86_64. No aarch64 figure is claimed (known-issues).

## Left to tuning

The SET and push-pull rows, the envelope time constants (sag attack and release, grid recovery, heat
time) and the bias offset are open to tuning by ear on real music. The envelope time constants and
the bias offset are ports 22 to 26 (the chain page), so they need no rebuild; the SET row and the
push-pull drive are constants in `voicing.rs`.

## Choices, with reasons

- The Classic OTL preset (12AU7 into 6080) plays at Amount 0: its 6080 row already gives H2 -40 dBc
  (1 percent) there.
- Makeup is applied before warmth and the transformer, so warmth and the transformer shape a
  level-matched signal; the offset's inverse comes after them (above).
- The DC blocker acts on the departure from the curve's odd part, not on the driven input (a
  saturated curve would let the driven input's slow part through, unbounded); a DC level at the
  input passes.
- The SET transformer's saturation is a gain, and an OTL's table takes half the mirror (above).
- Hybrid's limiter-mixed share (above).
- ADAA2 is the antialiasing form, for the alias bounds (above).

## Proofs

`tests/calibration.rs` (rows in dBc, level match, load, even, bloom cap, Hybrid's colour and its
no-brickwall top, the SET transformer against the offset, the fallback drive), `aliasing.rs`,
`glides.rs` (every voicing), `rt_safety.rs` (no allocation, non-finite input, DC, exact zeros, port
edges, `clear_signal`, `reset`, the output-peak bound by voicing with low squares, the transformer's
cases and the low-square cases nearest the ceiling, the low-level rise; the fresh-stage grid and its
`#[ignore]`d full form), `timing.rs` (its own binary, one test at a time: the tail cost, the
per-block cost of every structural change, the NaN run), `determinism.rs` (latest change wins),
`latency.rs`, `common_self.rs` (the harness).
