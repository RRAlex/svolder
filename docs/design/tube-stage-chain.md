<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# The tube stage in the chain: the plugin, its build and its delivery

The tube stage's sound is `crates/svolder-tube` (its own page, `tube-stage.md`). This page is how
that code reaches the computer-side chain: the LADSPA plugin it is wrapped in, how the plugin is
built and embedded, how the chain loads it, and the port table every side reads.

## The plugin

- **Name and identity.** The plugin's label is `svolder_tube`, its LADSPA unique ID is `0x2D5` (725,
  in LADSPA's local range 1 to 0x3FF), its maker `svolder`, its copyright `GPL-3.0-or-later`. It has
  one descriptor (index 0); any other index returns NULL. It sets the hard-real-time flag and not
  `INPLACE_BROKEN`: a host may run it with the same buffer in and out.
- **Ports.** Exactly the table `svolder_tube::ports::PORTS` (below): 4 audio, 23 control inputs, 1
  control output. The descriptor is built from that table at compile time, so a renamed or re-ranged
  port changes the plugin and the host's settings together.
- **The C ABI is written by hand** from the layout of `ladspa.h`
  (`crates/svolder-tube-ladspa/src/lib.rs`). The `ladspa` crate is not used: it has been
  unmaintained since 2018 and has open NULL-pointer bugs. Every entry point is NULL-safe:
  `connect_port` with a NULL handle or an out-of-range port does nothing, `run` with a NULL handle
  or an audio port left unconnected returns, `cleanup(NULL)` returns.
- **Run.** Each call reads the 23 control ports (an unconnected one reads as its default), turns
  them into `Params` with `Params::from_ports` (clamped, a non-finite value takes the default,
  integers round) and hands them to the stage; copies the input to the output with an overlap-safe
  copy (a host that gives one buffer to ports of different channels, such as `out_l` and `in_r`,
  gets a chunked copy that reads both channels before it writes either); runs the stage in place on
  the output; and writes the stage's latency to the `latency` port. Nothing is allocated, locked or
  logged in `run`.
- **Instantiate and cleanup** are the only places that touch an allocator: one `malloc` of the
  instance (the connected pointers and the stage), one `free` in `cleanup`. A rate of 0 gives NULL
  (and frees what it took). A rate above 384 000 Hz, which the stage does not run at, gives an
  instance that copies its input to its output bit for bit and reports a latency of 0, so a graph
  that holds the node at 705.6 or 768 kHz keeps playing the sound it is given.
- **Latency.** The stage delays by L whole host samples at a given rate (oversampling's filters;
  `latency_for`: 117 samples at 44.1 kHz, 71 at 48 kHz, 27 or fewer above), a constant per rate;
  with the stage off the plugin passes the input through bit for bit, also L samples late, so
  switching on and off has no comb. The plugin writes L to the `latency` port at `activate` and on
  every `run`. `activate` also calls `Stage::reset`, which clears every bit of history, so a resume
  after a pause replays nothing of the playback before (the load test runs noise, deactivate,
  activate, silence and wants exact zeros past L). PipeWire 1.6.2 reads that port: its filter-graph
  reads it when it activates the graph and the node then reports it as `ProcessLatency` (the `rate`
  field, in samples) on both the capture and the playback node; `make tube-load` checks it on every
  run once L is above 0 (a missing `ProcessLatency` entry reads as 0, so at L = 0 the check proves
  nothing about the port).

## The default hints

LADSPA's default hints can say only 0, 1, 100, 440, the minimum, the maximum, and low, middle and
high of the range (linear or logarithmic). Several defaults in the table (sag 20, zout 30, zload
300, res_hz 70) have no exact hint. The descriptor gives each control the exact hint when one exists
(checked in this order: minimum, maximum, 0, 1, 100, low, middle, high; all linear) and no default
hint when none does. It never gives a near one. svolder's configuration therefore sets every control
port explicitly (`control = { ... }` in the node, and `set-param` after), and a host that only reads
the hints sees defaults only where they are exact. `on` is a toggle: its hint is `TOGGLED` with the
default hint 0, no bounds; the plugin reads any value above 0 as on.

## The build

- **Three crates.**
  - `crates/svolder-tube` (the DSP): a workspace member, `no_std`, no allocation.
  - `crates/svolder-tube-ladspa` (the shim): a `cdylib` outside the workspace (the root `Cargo.toml`
    excludes it), with its own `Cargo.lock` and `[profile.release]` (`panic = "abort"`,
    `codegen-units = 1`, `lto`, `opt-level = 3`, `strip`). A `no_std` cdylib cannot link with the
    workspace's unwinding dev profile, which is why it is not a member.
  - `crates/svolder-tube-so` (a workspace member): `build.rs` builds the shim and the crate exposes
    `PLUGIN: &[u8]`, `PLUGIN_HASH: &str` (the first 12 hex digits of the bytes' SHA-256) and
    `LABEL`. A plain `cargo build` or `cargo test` anywhere therefore makes the plugin.
- **The nested build** (`crates/svolder-tube-so/build.rs`) runs `cargo build --release --locked
  --target $TARGET` for the shim into a directory under `OUT_DIR` (with `--offline` when
  `CARGO_NET_OFFLINE` is `true`: a build script cannot see the `--offline` flag, only that setting
  or `net.offline` in a config file, and the nested cargo inherits both). It starts from a clean
  build environment: every inherited `CARGO_*` that changes a build, `RUSTFLAGS`, `RUSTC_WRAPPER`
  (`cargo auditable` sets one) and `RUSTC_WORKSPACE_WRAPPER` are removed; `PATH`, `HOME`,
  `CARGO_HOME`, `RUSTUP_*` and the fetch settings (`CARGO_HTTP_*`, `CARGO_NET_*`, `CARGO_REGISTR*`)
  stay. It sets its own flags: no startup files and no default libraries at the link, no executable
  stack, no build id, path prefixes remapped (the checkout to `/svolder`, the cargo home to
  `/cargo`) so the bytes do not depend on where it was built, and for a musl target `-C
  target-feature=-crt-static` (musl's default static runtime cannot make a shared object). It reruns
  when the shim's sources or lock, or the DSP crate's sources, change.
- **The version in the shim's lock.** The DSP crate and the shim both carry the fixed version
  `0.0.0` (both are `publish = false`), so the shim's `Cargo.lock` never changes with a release's
  version bump.
- **Fallback.** `SVOLDER_TUBE_SO_BUILT=<file>` skips the nested build and embeds that file (the
  build reruns when the file changes): for a build that must make the shared object in a step of its
  own. No build uses it.
- **No libc.** The library names no other library (`DT_NEEDED` is empty), has no `TEXTREL`, exports
  one symbol (`ladspa_descriptor`) and leaves `malloc`, `free`, `abort` and the memory routines the
  compiler calls (`memmove`, `memcpy`, `memset`, `memcmp`) undefined, to be resolved from the host
  process when it is loaded. It loads into any distro's PipeWire (glibc or not) while svolder itself
  is a static musl binary. `make tube-plugin-check` reads the host build's embedded bytes (written
  out by the `write_plugin` example, never the newest file on disk) and, when `make static` has run,
  each architecture's with `readelf` and fails on a library, a `TEXTREL`, a second exported symbol,
  another undefined symbol, a segment that is writable and executable at once or an executable
  stack.
- **Reproducible.** Same sources, same compiler and the remapped prefixes give the same bytes; `make
  repro-check` (the static builds twice) compares them with everything else in the release.
- **Source tarball.** The release's source tarball vendors the workspace's crates; the shim's lock
  is vendored with it (`cargo vendor --sync`), so the tarball builds offline.

## The delivery

svolder writes `PLUGIN` to `$XDG_STATE_HOME/svolder/plugins/svolder-tube-<hash12>.so` at apply time,
with the speakers WAV's checks (an absolute path with no quote, backslash or control character) and
its atomic writer, and the chain's node names that path in `plugin = "..."`. The name carries the
hash, so an upgrade while a chain runs leaves the old chain its own file; apply removes the other
`svolder-tube-*.so` files only after the new chain is up. The file must outlive every running chain:
a rate change makes PipeWire open it again. `SVOLDER_TUBE_PLUGIN=<absolute path>` replaces the
embedded bytes, for the failed-load tests.

### The sandbox

svolder's unit runs `pipewire -c host-eq.conf` with `MemoryDenyWriteExecute=yes`,
`SystemCallFilter=@system-service`, `NoNewPrivileges`, `LockPersonality`, `RestrictNamespaces` and
`SystemCallArchitectures=native`. The plugin maps no writable-executable segment and calls no system
call of its own. `make tube-load` proves it on a real unit: a transient service
`svolder-tube-load-<pid>` (with a runtime limit of 300 s) with those properties runs `pipewire -c`
against a private PipeWire (its environment names only the private runtime directory), loads the
plugin by absolute path in a filter-chain with only the tube node, and a 997 Hz sine at -12 dBFS
through it into a pipe sink comes out equal, bit for bit, to the same sine through a control chain
of builtin copy nodes, delayed by L samples more; the latency PipeWire reports is L. The unit is
stopped by its exact name on every exit.

## The port table

Index, name, kind, range, default. The default hint column is what the descriptor gives (see above).

| # | name | kind | range | default | hint |
|---|---|---|---|---|---|
| 0-3 | `in_l` `in_r` `out_l` `out_r` | audio | | | none |
| 4 | `on` | control in, toggle | 0-1 | 0 | toggle, 0 |
| 5 | `voicing` | control in, integer | 0-3 (OTL, Hybrid, SET, Push-pull) | 0 | minimum |
| 6 | `tube` | control in, integer | 0-2 (stock, alt 1, alt 2) | 0 | minimum |
| 7 | `number` | control in, integer | 0-65535 | 1 | 1 |
| 8 | `amount` | control in | -20..30 dB | 0 | 0 |
| 9 | `even` | control in | 0-100 | 50 | middle |
| 10 | `warmth` | control in | 0-100 | 0 | minimum |
| 11 | `sag` | control in | 0-100 | 20 | none |
| 12 | `zout` | control in | 0.1-200 ohm | 30 | none |
| 13 | `zload` | control in | 4-1000 ohm | 300 | none |
| 14 | `res_hz` | control in | 20-200 Hz | 70 | none |
| 15 | `peak` | control in | 1-3 | 1.5 | low |
| 16-19 | `grid` `heat` `mismatch` `drift` | control in | 0-100 | 100 | maximum |
| 20 | `noise` | control in | 0-100 | 0 | minimum |
| 21 | `offset` | control in | -60..40 dB | 0 | 0 |
| 22 | `t_sag_att` | control in | 0-1000 ms | 0 | minimum |
| 23 | `t_sag_rel` | control in | 0-10000 ms | 0 | minimum |
| 24 | `t_grid` | control in | 0-10000 ms | 0 | minimum |
| 25 | `t_heat` | control in | 0-600 s | 0 | minimum |
| 26 | `t_bias` | control in | -1..1 | 0 | 0 |
| 27 | `latency` | control out | 0-4096 samples | | bounds only |

Ports 22 to 25 read 0 as "the voicing's own". Ports 22 to 26 are raw constants set through the
command line and `host-eq.toml` only; no screen shows them.

## Proofs

- `crates/svolder-tube-so/tests/dlopen.rs` loads the embedded bytes with `dlopen`, as a host does,
  and checks every port's name, kind, bounds, integer and toggle flags and default hint against
  `PORTS`; the rates 44 100 to 384 000, a bit-exact pass-through at 384 001, 705 600 and 768 000,
  and NULL at 0; a pass-through with `on` 0 in blocks of 1, 7, 64 and 1024, in and out apart and
  aliased, equal to the input delayed by the reported latency bit for bit; NULL handles, NULL data
  and out-of-range ports; that `cleanup` frees what `instantiate` took (the test binary's `malloc`
  and `free` count the calls); that `run` and `connect_port` touch no allocator; and that the
  control ports are read on every run and a NaN in all of them leaves the output finite; that
  `activate` after a block of noise leaves exact zeros for silence; and that ports sharing one
  buffer across channels give the same output as separate buffers.
- `make tube-plugin-check`: the ELF checks above, on the host build and both static builds.
- `make tube-release-check`: the stage's own tests in the release profile (`cargo test --release
  -p svolder-tube`), where the no-clip grid and the real-time and timing proofs run; `make gate`
  runs it.
- `make tube-load` (opt-in, private PipeWire): the sandboxed load and the delay.

## The stage in the chain

The controller side lives in `crates/svolder-host/src/eq/tube.rs` (settings, the plugin file) and
`crates/svolder-host/src/eq/control/tube.rs` (the lifecycle).

- **Place.** One stereo `ladspa` node named `tube`, last in the graph, after loudness, crossfeed and
  the speakers' stage, where an amp sits; one stereo node means one supply's sag for both channels.
  Its inputs are the last stage's outputs (`lmix`/`rmix`, or `lvs`/`rvs`) and the graph's outputs
  are `tube:out_l` and `tube:out_r`. Every control port is written in the node's `control` block,
  `on` as 0. A chain that never had the stage switched on has no node, and its config is byte for
  byte the golden config of a chain with no node (golden files in the manager's tests).
- **First switch-on.** A graph-shape change rebuilds the chain, so the node joins only here, at one
  short dropout; crossfeed's nodes always sit in the graph, which makes it no precedent. The plugin
  is written (hash-named, atomically, with the speakers path checks) and the chain is applied once
  with the node. With the EQ off the chain is applied flat for the tube alone, as crossfeed's is.
  After that off is a bit-exact bypass and the node stays in the graph: every switch-on, knob,
  voicing or preset is a seamless `set-param` with the port names of `svolder_tube::ports`
  (`tube:amount`). Off sends `on` 0 and keeps the node; the chain that runs for the tube alone is
  removed instead, and takes the node with it (`tube_loaded` false).
- **State.** `host-eq.toml` keeps `[tube]` (the voicing by its port number and a table of knobs per
  voicing), `tube_on` and `tube_loaded`. A number may be written as an integer or a float. A value
  that is not a number in the plugin's range (a word, a table, a whole number too large), or a
  `zout` outside its voicing's (OTL 25-120, Hybrid 0.1-1, SET 16-38, Push-pull 2-16 ohm), puts that
  voicing's stock values back, with a warning in the view; a bad load or imperfection likewise, and
  a voicing that is not 0 to 3 is the stock voicing. A hand edit never makes the file unreadable.
  The settings are written when changes have been quiet for half a second, and at every on, off and
  stop.
- **Restarts clean,** as crossfeed does, with the settings kept and no scene recalled at start.
  After an owner's start, a chain restart, a rate change, an output switch or a graceful stop the
  stage is off; the settings and `tube_loaded` stay, and the config a restart reads has the node
  off. An output switch, a rate change or a start over a state that says on sends `on` 0 to the node
  that may still play (a node that stays across a new rate keeps the controls it was given). A graph
  rate above 384 kHz refuses the switch-on, as the other stages' are; a node already in the graph
  passes the sound through at such a rate. What was last sent to the node is forgotten at every
  rebuild of the graph, whether the stage is on or off, so the next switch-on sends every port.
- **Rebuilds svolder makes.** Choosing a speakers set, a new curve or any other apply svolder makes
  puts a new chain in front of the sink with the node off. A stage that was on stays on: once the
  chain is up, every port and `on` 1 are sent again, as crossfeed's and the speakers' stages are.
  Only the events above (an owner's start, a chain restart svolder did not ask for, a rate change,
  an output switch) turn it off.
- **The bypass.** The bypass turns the tube off with the other stages and brings it back when it
  ends (`on` 0 while held, the user's `on` after); the tube playing is a stage that ends a held
  bypass when it is switched on. The held tube is kept in memory only, so it is not brought back by
  an owner that started after the bypass was set, which finds every stage off.
- **Knob streams.** Changes are marked due and the 50 ms tick sends the newest in one line, only the
  ports that differ from the last line.
- **Fallback.** A plugin that cannot be written (a read-only or full state directory) leaves the
  node out of the apply. A chain that is started with the node is checked to have come up with it,
  whatever manager runs it: `pw-dump` must list the `svolder_eq` node with every control of the
  stage, within 3 s (a chain seen to be gone ends the wait at once), and under systemd the unit must
  also be the same process (`MainPID`), still active and with the same `NRestarts` after a further
  300 ms; a unit that is `active` as it forks says nothing of a `pipewire` that exits while it loads
  the plugin. A chain that fails the check is started again without the node (after `systemctl
  --user reset-failed` for the unit, whose start limit the failures may have reached), and a failure
  of that second start's own staging is cleaned up like any chain that did not start. Either way the
  EQ plays, the stage is off and not loaded, and the view carries the reason.
- **Naming and cleanup.** `svolder-tube-<hash>.so` under `$XDG_STATE_HOME/svolder/plugins/`. Other
  `svolder-tube-*.so` files are removed only after the new chain is up (all of them when the chain
  has no node, and at a remove), so a chain that runs through an upgrade keeps its own file.

## Headroom

- **Where the node's volume is applied.** Before the filter graph, so the stage sees it. Measured on
  a private PipeWire with a graph of two `clamp` nodes (limits ±0.5) and a 0.8-amplitude sine: with
  the chain node's `channelVolumes` at 1.0 the output peaks at 0.5; at 0.5 it peaks at 0.4 (the
  volume came first, nothing clipped), where a volume applied after the graph would have given 0.25.
  The loudness reading (`SinkLevel`) is the whole computer volume: the sink's and the node's, of
  which only the node's and the streams' reach the stage.
- **The reserve.** While the config holds the node, on or off, the preamp pays `presets::RESERVE_DB`
  (the stage's gain is at most that, flat, in its worst case), so the played gain stays at or under
  unity with the stage on or off and a switch-on changes no preamp. The reserve is in the config's
  preamp (`conf_text`), in the controller's stage gain (`EqControl::stage_gain`), in the config's
  stage cost (`loaded_stage_db`, `kept_stage_db`) and in `TubeView.reserve_db`, which is 4.5 dB
  while the chain holds the node (`loaded`), the tube on or off, and 0 while it does not: before the
  first switch-on, after the chain is removed (the computer EQ or a tube that played alone turned
  off, with no other stage on and nothing playing) and after a failed load. A chain with no node
  keeps its preamp to the bit.
  The first load rebuilds the chain, so that one change of preamp comes with the rebuild; svolder's
  own rebuilds, a held bypass's return while a stream plays and a chain restart keep the node and so
  the same reserve.
- **The offset.** The colour follows the recording's level, not the volume knob, so the stage is
  told what the other stages and the node's volume do to the signal; a listener who turns the
  computer volume instead of an amp's knob switches "drive follows volume" on (off by default).
  Each tick the `offset` port is -P - N, with P the preamp the chain plays and N the
  chain node's own volume in dB (the sink's volume is applied after the chain, so it never reaches
  the stage). With the drive following the volume it is -P - N + W, W being the whole computer
  volume (the sink's and the node's), that is -P + the sink's dB. While the virtual speakers play
  their set's level is subtracted too. It is sent in tenths of a dB, within the port's range, never
  under 0 dB (a lower drive would only raise the stage's makeup, and the reserve covers its peaks at
  the reference level), only when it changes, through the same coalesced `set-param` as the other
  ports. A muted or unread volume keeps the last reading. The node's share comes from the 1 s graph
  read (`SinkLevel.node`). The stage glides the port itself.
- **Pass-through.** Off with the EQ and every other stage off and a stream playing keeps the chain
  as a pass-through (the node and the reserve stay until the music pauses), as the other stages do,
  so the on/off comparison is not a step of the reserve; with nothing playing the chain is removed.
  A bypass's return keeps the node only while a stream plays; a chain it removed comes back in one
  rebuild that holds the node.
- **The levels.** `ChainLevels.tube_db` is -(the reserve) while the node is loaded; `space_db` is
  the crossfeed's cost (or the speakers' level) only, and the total includes the reserve.
- **The lab.** `eq/lab.rs` models the node as a flat gain of `RESERVE_DB` while its `on` port is up
  (nothing in bypass or without the node), after the speakers' stage, and the unity rule is asked
  with it. The tube profile draws on, off, the four voicings and the drive following the volume
  among every other event. No tube event is exempt from the level-rise rule except a switch-on while
  the virtual speakers play, whose first line gives back the set's level as a speakers switch-on
  does.
