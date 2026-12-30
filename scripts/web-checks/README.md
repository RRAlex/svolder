<!--
SPDX-FileCopyrightText: 2026 the svolder authors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# The web UI's checks

Node harnesses (`node/*.mjs`) and browser checks (`*.py`, in headless Chromium and Firefox) for the web
UI: the core of the page, its popups, the five themes, Ember's effects and smoke, and the Home Assistant
cards. A canvas is read as numbers (`readPixels`, float readbacks, a recording canvas); no check judges a
picture. Each check runs against a throwaway fake daemon (never the installed binaries, never ports 8737
or 8738) and keeps its whole output in `target/web-checks/out/`. The drivers' ports (geckodriver's
WebDriver and BiDi ports, Chromium's debugging port) are picked free, so two runs can share a machine.

[COVERAGE.md](COVERAGE.md) maps each rule to the check that proves it.
[docs/design/testing.md](../../docs/design/testing.md) says where these checks sit among svolder's
other tests, and [docs/design/themes-and-effects.md](../../docs/design/themes-and-effects.md)
describes what they cover. When to run which gate, and how long it takes, is in
[CONTRIBUTING.md](../../CONTRIBUTING.md#which-gate-to-run-when).

## Run it

```sh
make web-checks-task    # the quick gate with the logic-only checks in Chromium only: a task or a lane end
make web-checks-quick   # the page changed, the smoke did not
make web-checks         # everything, before merging any change to the web page
```

One check on its own, from the repository root (build the daemon first with `cargo build -p
svolderd`; the browser checks start `target/debug/svolderd`):

```sh
node scripts/web-checks/node/director.mjs     # a node harness: no browser, a few seconds
python3 scripts/web-checks/haze.py chromium   # a browser check: chromium or firefox
python3 scripts/web-checks/notes.py firefox look   # some take a section name; see the file's header
```

Every check prints one line per assertion, `ok` or `FAIL` with the numbers it read, and exits 1 on
any failure. `run-all.sh` is the entry point of both make targets: it runs every check, prints one
line per check with its time and last output line, then a total.

## Requirements

`node` with `node-jsdom`, `python3` with `python3-websockets`, `python3-numpy` and `python3-pil` (apt packages),
`chromium`, `firefox` and `geckodriver` (the browsers may be snaps), and a Rust toolchain to build
`svolderd`. `run-all.sh` names anything missing and stops before it runs a check.

## Which gate runs what

- `make web-checks`: every node harness, every browser check in both browsers, the gate refusal;
  before a merge, and whenever a smoke file or one of the smoke's own checks changed.
- `make web-checks-task`: the quick gate's set with the logic-only checks in Chromium only; the
  rung for a task or a lane end (the ladder is below).
- `make web-checks-quick`: the node harnesses, the checks that leave the smoke alone (effects menu
  and layout, the Tone message, the ring click, the curve's drag, Now playing, the visualizer,
  devices, a Loki Max's presets, the page over https, the Firefox preload) and `smoke_quick.py` per browser; after a
  change to the page, the styles or the templates that does not touch the smoke.

### The gate ladder

Which rung to run, from the smallest ([CONTRIBUTING](../../CONTRIBUTING.md#which-gate-to-run-when) says
how long they take; the times
of each check are in `target/web-checks/timing.tsv`).

| Rung | What to run |
|---|---|
| A task (in the implementer's own worktree) | `make web-touched` names the checks the change affects (below), and at CODE DONE a web lane runs `make web-checks-affected` beside it (below); `cargo fmt` and `clippy` on the touched crates, `cargo test -p <crate>`, `make web-snippets`, the node harnesses (`node scripts/web-checks/node/NAME.mjs`, seconds each), and the browser checks the change touches by name, in Chromium: `python3 scripts/web-checks/NAME.py chromium`. For a whole web change `make web-checks-task` |
| A lane end (the review) | `make check`, `make web-checks-task`; the checks that changed, in both engines by name |
| A merge to main | `make check`, `make web-checks` (the full gate: every check, Firefox included; a pool check whose inputs did not change is `cached`, see the result cache), `make host-e2e` once, `make e2e` once when the Bluetooth path changed |
| A milestone merge | the merge rung, then `make host-e2e` five times, `make preamp-lab`, `nightdrive_timing.py` and the smoke's timing on a quiet machine |
| A release (a tag) | `make web-checks-cold` (the full gate with nothing reused) before the version is tagged, then the milestone rung on the export tree with its own `CARGO_TARGET_DIR`, `make repro-check`, `make packages`, `make web-shots`, `make ha-shots` (needs the Home Assistant of the HA_* variables in its help), `make gnome-shots` (a headless GNOME Shell; no outside service) |

Firefox: the checks of the page's layout, its pointer events, its canvas and its fonts run in both
engines on every web gate. The logic-only checks (`space_key`, `device_presets`, `core_rows`: the `logic_only` list in `run-all.sh`)
run in Chromium only on `make web-checks-task` and in both on the quick and the full gate, so
Firefox sees every check at least at the merge rung. A mutant run never blocks a task or a lane end.

### Running them

The gates run their browser checks `WEB_CHECKS_JOBS` at a time. The default is a quarter of the
cores (6 on 24), cut to two thirds, a half or 2 when the CPU is contended: the rule reads the
kernel's pressure stall information, `/proc/pressure/cpu`'s `some` line, `avg10` under 10 % keeps the
quarter, under 30 % two thirds, under 60 % a half, more than that 2 (never fewer than 2 nor more
than 12). It is not the load average, which counts tasks waiting on I/O and so reads high on idle
CPUs. The run says which number it chose and why; `WEB_CHECKS_JOBS=N` overrides it, `1` is one by one
(the serial lane's timing parts after the others). The checks run longest first (the `weight` table in
`run-all.sh`; refresh it from a run's times when the checks change). Every check has its own daemon
home, free ports, browser profile and output files, so any two can run side by side. A check that
fails beside others is run once more alone: passing alone is `flaky` (counted as passed, named in
the total line, both outputs kept in `target/web-checks/out/NAME.out` and `NAME.again.out`),
failing again is `FAIL`.

The gate lock, `/tmp/svolder/web-gate.lock` (`WEB_CHECKS_LOCK` names another file for a test of the
gate itself), is shared by every gate and lane on the machine: a browser check holds it shared
(`flock -s`), any number at once; a check that asserts a pace holds it exclusive (`flock -x`) and so
runs with no other browser check of any lane beside it. The re-run of a failed check holds it
exclusive too, so "failed alone" means alone on the machine's gate. A check that waits more than 10 s
for the lock prints `waiting for the gate lock (held by another gate)`, and its row ends with
`(waited N s for the gate lock)`: the seconds in a check's row and in its verdict are its own, the
wait is kept out of them (`lockwait.sh`, proved by `gate_wait.sh`); the lock is not fair
(shared holders keep arriving), so a long wait means another gate's pool is running. On both gates
these run one at a time in the exclusive lane after the parallel part: `nightdrive_timing.py`
(Night drive's draw cost, its draws and floor rows a second, the budget's rate rule, its phone budget and the tap under a slowed CPU; every case of it is a timing one), `notes.py` whole (its note cases depend on real input pace and smoke timing) and the timing part of each
script in `split_scripts` (`run-all.sh`): `smoke_core.py`, `smoke_page.py`, `haze.py`, `effects_cycle.py`,
`scroll.py`, `smoke_quick.py` and `sources.py`. Each of those runs twice: `--part logic` (the cases about state, geometry, dye sums and notes formed) in the
pool like any browser check, cached, label `NAME-ENGINE`; `--part timing` (the cases that read a frame rate, a wall-clock pace or a
frame gap) in the serial lane, cold, label `NAME_timing-ENGINE`. A script run by hand with no `--part` runs both. A timing check that fails is run once more alone at the end of the serial lane: passing is
`flaky` (listed in the total line, never cached), failing again is `FAIL`; the lane waits for no quiet
machine. A TERM or Ctrl-C stops every running check, and their browsers and daemons with them.

#### The serial lane's timing parts

`parts.py` takes `--part logic|timing|all` out of the command line (default `all`) and answers
`part_has(kind)` and `counts(timing)`; a check's `check(..., timing=True)` is counted only in the
timing part (and in `all`), every other case only in the logic part. No case is dropped and no limit moved:
the two parts' counts add up to the whole file's.

| Script | The timing part holds | Why it reads the clock |
| --- | --- | --- |
| `smoke_core.py` | the hidden-tab page: the test canvas, the calm rate band, no frames while hidden, the first frame's `dt` after showing, the loop running on; and `back from away: frames resume` (more than 5 frames in 1 s) | frame rate and frame gaps, with the hidden waits |
| `smoke_page.py` | `calm_rhythm`'s own-handle half: the calm rate below the red zone, more than 40 frames a second in it | frames a second against a band |
| `haze.py` | the wide page's calm rate (20 s untouched), and the stroke's pace against the recorded baseline | a rate, and dye along a stroke at set seconds |
| `effects_cycle.py` | the calm rate after ten rounds and the draw calls per simulated frame before and after | rates over 2 s windows |
| `scroll.py` | the `desktop` and `touch` sections: velocity after wheel steps and a pan a set time apart, the burst's peak speed, the calm rhythm after | velocity decays on the wall clock |
| `smoke_quick.py` | the calm rate | frames a second |
| `notes.py` (not split: the whole script is in the serial lane) | every case | notes form from real input pace and smoke timing; its "logic" cases (calm notes, thin-smoke stir, the 0.2 s amp peak, ordinary moves settling) failed in a loaded pool |
| `sources.py` | the 4 coalesced moves 12 ms apart (3 pushes), the 300 ms pause then a 20 ms move | the page's own clock against the browser's event times (a timer 90 ms late loses a push) |

Everything else of these files runs in the logic part. When unsure, a case was kept in the timing part.
`scroll.py`'s smear section reads the dye after waiting for two smoke frames (`two_frames`), so a
stalled frame cannot read before the scroll is applied. `smoke_page.py`'s `lost link: back, frames
resume` (more than 5 frames in 3 s) stays in the logic part: its floor is far under the loop's rate.

### The fake clock

An assert that counts what the page's own timers and frames do in a stretch of time (draws in 5 s, writes
in 3 s) reads the machine's load as well as the page's code on the real clock. `fakeclock.py` gives such a
case a clock it moves itself: `install(b)` before the page loads (Chromium
`Page.addScriptToEvaluateOnNewDocument`, Firefox a WebDriver BiDi preload script), `take(b)` once the page
has booted and settled on the real clock (it then freezes `performance.now`, `Date.now`, `setTimeout`,
`setInterval` and `requestAnimationFrame`, the timers and frames already waiting move over with the time
they had left), and `advance(b, ms)` to move it, a frame every 1/60 s and every due timer in order, with the
page's promises and the daemon's messages let through between the steps. The count in 5 virtual seconds
is then the page's, the same on a quiet and a loaded machine (Night drive's Still: 5 draws in 5 s, the
readout's box: 6 writes in 3 s, in both engines). Fetches and sockets stay real, so a case that depends on
the daemon's pace in real time does not use it; its limits: `setTimeout(0)` chains, `new Date()` with no argument, `event.timeStamp`, CSS animations and transitions, and iframes stay on the real clock; the cases that use it run in a browser of their own, since
the wrapped timers are in every page that browser loads. The cases on it: `nightdrive_theme.py`
`the_pace_on_a_fake_clock` (`ND_ONLY=pace` runs just those, seconds).

What stays real-time, and why:

- A draw's cost, the budget's step-down and a tap under a slowed CPU are the real work, so they are real
  and exclusive: `nightdrive_timing.py` (it now holds Night drive's phone budget too:
  `a_phone_stays_usable`, the step-down at 30x and the tap that opens the menu within a second at 6x, moved
  there from `nightdrive_theme.py`), and the timing parts of `smoke_core.py`, `haze.py`, `smoke_page.py`,
  `smoke_quick.py`, `effects_cycle.py`, `scroll.py`, `notes.py` whole (not split) and
  `sources.py` (the 20 and 300 ms pointer pauses against the browser's own event times, which a page
  clock cannot move; the rest of `sources.py` is its logic part, in the pool on the full gate).
- Still in the pool, and a failure under load there is re-run exclusive: `nightdrive_theme.py`'s waits for
  the fade and the volume bubble (a sleep of the check's against the page's timer, the check's sleeps
  are lower bounds so only a page timer more than a second late fails them), `visualizer.py` ("the chip goes
  after about a second", the same shape), `signal_theme.py` (no rate assert, only `within 3 s` waits) and
  `paper.py` (its rate-a-second hits belong to the web-themes lane).

### Which checks a change touches

`make web-touched` (`BASE=<rev>`, default `main`: a lane cut from a release branch passes that
branch; `BASE=A TO=B` for the diff A to B alone) runs `touched.py`: it lists the checks the changed
files affect, both engines, each with the file that made it affected, and prints the
`WEB_CHECKS_ONLY="..." bash scripts/web-checks/run-all.sh` line that runs them. The rule is that it
never under-selects: when in doubt it lists more and says why (a `WARNING` line).
`WEB_CHECKS_ONLY` takes labels between any white space; a name that is no check of that gate ends the
run with exit 2 and names it.

The map has two halves. A browser check records the files its browsers asked the daemon for on every
run, in `target/web-checks/deps/<script>-<engine>@<pid>.txt` (`common.py`; an asset path under
`/assets/` is a file of the web dir; one file per process, so the sweeps' child processes add up and
`touched.py` unions the files of a label). Those records are kept in the committed
`scripts/web-checks/load-map.json`, so a fresh worktree has them; a full gate run clears the
records at its start and rewrites the map at its end, when it passes (`touched.py --refresh` does
it by hand with `--refresh --replace`; plain `--refresh` only adds, so a partial run's records never shrink an entry; the merge commits the refreshed file after the full gate). Its format, which other tools may read:

```
{"licence_1": "...", "licence_2": "...",
 "web_files": ["core/a.js", ...],                 every file of the web dir when it was written
 "checks": {"nightdrive_theme-chromium": ["core/a.js", ...], ...}}   web-dir-relative paths
```

A browser check's files are the map's entry, this tree's records, its own script and the helpers
it imports. A node harness's files are its script and every file its string literals lead to
(relative to the script, under the web dir or under the repository root), followed through js
files: js, css, svg, json and rs files (the harness that reads `eq/control.rs` is listed when
it changes). A harness that names the web dir, or the root, as a base for computed paths depends on
every web file. A changed file lists every check whose files include it, and besides:

- a web file lists every browser check that loads anything from its area (`core/`, `fonts/`,
  `themes/<name>/`), so a line missing from a check's entry cannot drop it;
- a web file lists every browser check with no record (not in the map and not in this tree's
  records: a fresh worktree, a new check); the note says how many;
- a web file that no browser check has loaded (a new file, a stale map) lists every browser check;
- `common.py` lists every browser check; `parts.py` lists both parts of the seven split scripts;
- a file of the gate itself (`run-all.sh`, `fingerprint.py`, `gate_cache.sh`, `lockwait.sh`,
  `gate_wait.sh`) says the full gate is needed (`make web-checks`) and lists every check;
- another file here that no check reads and that is not a note, `touched.py` or the map prints a
  `WARNING` and lists every check.

A diff with no file under the web dir or here (a Rust-only diff) lists only the harnesses that name
a changed file, usually none: the daemon's Rust web code is not mapped. `make web-snippets` runs the
tool's own self-test on a fixture tree.

### Which checks name what a change touched

`make web-checks-affected` (`BASE=<rev>`, default `$WEB_CHECKS_BASE`, then the newest local
`release-X.Y.Z` branch behind HEAD, else `main`; `BASE=A TO=B` for the diff A to B alone; `LIST=1`
prints the labels and why and runs nothing; `TIMING=1` also runs the timing parts) runs
`scripts/web-affected.py`. It takes `web-touched`'s list and adds every
check whose script, helper or fixture NAMES something the diff adds or removes: an element id, a
popup's name or a menu row's words, an SSE event name, a quoted string of three words or twelve
characters (a note, a chip), in the files of the web dir and, for Rust, the page strings of
`src/web/` (never a test file) and the `send_json` event names. A change to a popup of
`core/popups/listed.js` also lists the checks that pin the popup list: a check whose own script
names two different popups of the list within 160 characters (it names the neighbours of the new
entry, not the entry). The words of a helper count for its importers only when three checks or fewer
import it. A label comes with its why (`token 'menu-popup-sound' in effects_menu.py`, the most
specific one). The timing parts are listed and left out of the run (`[timing]`, "owed to the gate
on a quiet machine"). The rest run in one `WEB_CHECKS_ONLY` run, both engines at once under the
gate's own lock; never wrap it in flock. Time: the replay of the 0.37.1 menu change lists about 25
labels, a 10-minute run on a quiet machine and over an hour while other lanes build; a daemon-only
change lists none. A change to a shared file such as `frame.css` brings `web-touched`'s list, which
is most of the gate.

What it never sees: a check that asserts a count or an order without naming the id (a loop to 7, a
length of 4), or a height, a band or a layout that moves without a name changing (0.37.1's note band
in tone_overlay). The lane still greps `scripts/web-checks/` for the old list by hand, as the rules
say. A token found in more than 10 check scripts is dropped as too common, and printed with its
count, so grep for it yourself. A change to a file of the gate itself (run-all.sh) still lists and
runs what the other files name and says the full gate is owed at merge.
`python3 -I scripts/web-affected.py --tokens-only BASE` lists what the tokens alone find.
`make gate-fails LOG=<gate.log>` lists every check still red at the end of a gate log with its FAIL
lines (triage starts from it). A check left at `retry` or `again` counts as red, and a log with no
closing `web-checks: N of N checks passed` line is a gate that did not finish (exit 2).

### The result cache

Every gate (`make web-checks`, `make web-checks-quick`, `make web-checks-task`) skips a pool browser
check whose last pass is still good. A check's fingerprint (`fingerprint.py`) is a hash of: the files cargo's dep-info lists for the `svolderd` and
`svolder` binaries (`target/debug/*.d`: every crate's sources, `profiles/*.toml`, the templates) apart
from the web dir except the daemon's own `wordmark.svg` and icons, `Cargo.*` and the compiler's version
(taken once per gate, after the build; the binary's own bytes instead when `SVOLDERD`, `SVOLDER` or
`SMOKE_EMBEDDED=1` gives or serves one; a listed file newer than its binary, or no dep-info, means no
fingerprint and nothing is cached); `fixtures/`; the web files the check loads (its entry in `load-map.json` taken by
area, `touched.web_scope`: every file of the `core/`, `fonts/` and `themes/<T>/` areas the entry reaches,
plus every web file no check loads; a check with no entry, or with `SMOKE_WEB` set, hashes the whole web
directory), so a theme change re-runs the checks `make web-touched` names and no others; the check's own
file and every helper it really imports or opens here (`common.py` and the rest, followed through their
own imports; not file names in comments); the gate's own files (`run-all.sh`, `fingerprint.py`,
`touched.py`, `lockwait.sh`); the engine's name; the browsers' versions; the env that moves the daemon or
the web dir (`SVOLDERD`, `SVOLDER`, `SMOKE_WEB`, `SMOKE_EMBEDDED`) and the env that chooses a check's
cases (`ND_ONLY`, `ND_CASES`, `WEB_CHECK_THEMES`, `WEB_CHECK_POPUPS`, `HAZE_SECTIONS`,
`SCROLL_SECTIONS`, `HIDDEN_SECS`, `LOOK_*`, `SVOLDER_FAKE_*`, `SECS`, `REPS`, the stills switches). A
pass stored under the same fingerprint is reused: the check is not run, its line says `cached`, its row
in `timing.tsv` has the verdict `cached` and 0 s, and the total line names the cached checks. Any change
to any of those inputs, an edited web file included, changes the fingerprint and the check runs. The system fonts (the fallbacks `phone_sweep` and `contrast` measure) are not hashed: `make web-checks-cold` after a font package change.

The full gate runs COLD (nothing reused) when you ask (`make web-checks-cold`, or
`WEB_CHECKS_NO_CACHE=1`) and by itself when a smoke file, a file of the check tooling or the load map
changed since the last full gate that passed (`run-all.sh` keeps their hash in
`target/web-checks/cache/full-gate.state`; none yet means cold; the files are `smoke_files` plus
`touched.py`, and the message says why). A cold run is mandatory before a version is TAGGED for a
release build: the cache vouches for a merge, a tag takes nothing on trust. The serial lane (the timing parts and
`nightdrive_timing.py`, which hold the gate lock exclusive) and the node harnesses never use the cache. The
cache lives in `target/web-checks/cache`, so `make clean` drops it.

A pass is stored at the end of the gate, after the map refresh (so it carries the scope the next gate computes), and only when the Rust sources, tooling and browsers are still what they were after the build and the check's own files and the whole web dir are what they were when it started; never a pass that needed the alone retry (a flaky check is dropped from the cache), never when a subset env var is set (that run was not the whole check), and never when a browser's
version cannot be read. Records are written atomically, one file per check and engine, in
the `cache` directory under `target/web-checks`; a failed run drops its record; `rm -r` the directory to start over.
The quick gate's refusal stays by changed
files, not fingerprints: it is about what the quick set does not run (the smoke's checks read
`common.py` too, and a fingerprint cannot vouch for a check that is not in the set). `gate_cache.sh`
proves the fingerprint on a throwaway tree, and fails when a check reads an environment variable that
is neither a subset switch nor on its neutral list; `make web-snippets`, part of `make check`, runs
it with `gate_refusal.sh` and `gate_wait.sh`.

Every run writes `target/web-checks/timing.tsv`, one row per run of a check (the label, the engine,
the lane `node`, `pool`, `again` (the alone retry of a pool or a serial check) or `serial`, the verdict, the wall seconds, the CPU seconds of the
check's waited-for descendants and the peak resident memory in MB of its largest process, from GNU
`time`), and ends with the serial lane's wall time and the 15 slowest runs.

`run-all.sh --list` prints the full gate's checks, one a line, `label|script|argument|part|lane`, and runs nothing: for
a runner that plans the lanes itself.

The quick and task gates refuse, with a message that names the file, says whether it is a smoke file
or the gate's own harness (`common.py`, `parts.py`, `tally.py`, `run-all.sh`, `COVERAGE.md`, `fingerprint.py`, `gate_cache.sh`, `lockwait.sh`, `gate_wait.sh`) and names the rung to run
(`make web-checks`, the merge rung), and exit 1, when a file of the smoke or one of its own checks changed against `main`
(`WEB_CHECKS_BASE` names another base) in the commits, the working tree or the untracked files. The
list is `smoke_files` in `run-all.sh`: the smoke's scripts under `bins/svolderd/web/themes/ember/`,
`effects.js` (it starts and stops the smoke, and the quick gate does not cycle effects), the
smoke's checks and tools here, `COVERAGE.md` and the node harnesses of the smoke (`director`, `effects`, `look-values`, `model`, `notes`, `sources` and their `mutate_*.sh`; the other harnesses and the fixtures belong to the quick gate). `gate_refusal.sh` proves the refusal on a throwaway
repository. Outside a git checkout the gate runs and says it could not tell.

## What is here

Each script says at its head what it covers and how to run it, and [COVERAGE.md](COVERAGE.md) maps each
rule to the check that proves it. The families:

- **The gate itself**: `run-all.sh` with `lockwait.sh`, `parts.py`, `touched.py`, `fingerprint.py` and `gate_cache.sh`;
  what checks its lists and tables (`node-list.py`, `snippets.py`, `gate_refusal.sh`, `gate_wait.sh`); and
  `make routes-doc-check` (`scripts/routes-doc-check.py`), the daemon's routes against their page.
- **What the checks share** (no checks): `common.py` (fake daemon and browser drivers), `tally.py`, `fakeclock.py`,
  `computer_base.py`, `smoke_base.py`, `smoke_probe.py`, `nightdrive_base.py`, `voidgarden_base.py`, `sweep_states.py`;
  for the harnesses `node/tally.mjs`, `node/dom.mjs` (jsdom), `node/popup-rig.mjs`, `node/controls-rig.mjs`,
  `node/html-same.mjs` and `node/look-values.mjs`.
- **The smoke and the effects**: `node/model.mjs`, `node/notes.mjs`, `node/sources.mjs`, `node/director.mjs`,
  `node/effects.mjs`, `smoke_*.py`, `notes.py`, `sources.py`, `haze.py`, `scroll.py`, `sweep.py` and `effects_*.py`.
- **The core of the page**: `node/core-*.mjs` (store, stream, actions, router, modal, menu, keys, popups and their
  tabs, the computer's side) with `node/switch.mjs`, `node/contract.mjs`, `node/frame-keys.mjs`, `node/tone-*.mjs`
  and `node/plot.mjs`; in a browser `computer_core.py`, `no_device.py`, `core_rows.py`, `modal.py` and `popups.py`.
- **The popups in a browser**, in every theme: `devices_popup.py`, `eq_library.py`, `crossfeed_popup.py`,
  `loudness_popup.py`, `tube_popup.py`, `scenes_popup.py`, `setup_popup.py`, `speakers_popup.py`.
- **Every theme**: `contract.py`, `completeness.py`, `keys.py`, `frame_button.py`, `space_key.py`.
- **Ember**: `node/ember-*.mjs`, `computer_ember.py`, `arrange.py`, and the page's cards and hands (`playing.py`,
  `visualizer.py`, `tone_*.py`, `knob_click.py`, `device_presets.py`, `reduced_motion.py`, `touch.py`).
- **Signal**: `node/signal-*.mjs`, `signal_theme.py`, `computer_signal.py`, `signal_vu.py`.
- **Paper**: `node/paper-*.mjs`, `paper.py`, `computer_paper.py`.
- **Night drive**: `node/nightdrive-*.mjs`, `nightdrive_*.py`, `computer_nightdrive.py`.
- **Void Garden**: `node/voidgarden-*.mjs`, `voidgarden_*.py` and the by-hand comparison tools `vg_*.py`.
- **Every page at once**: `contrast.py` and `phone_sweep.py` (full gate only).
- **Home Assistant cards**: `ha_cards.py`.
- **Stills, for looking**: `paper_shots.py`, `signal_shots.py`, `nightdrive_shots.py`, `voidgarden_shots.py`,
  `voidgarden_readme.py`.

## The approved look

The smoke's numbers live in `TUNING` (`bins/svolderd/web/themes/ember/smoke-model.js`). The numbers
the node scenarios are written for are copied once, in `node/look-values.mjs`. To retune on purpose, change
a number in `TUNING` and in that file together. While they differ, `node/model.mjs` fails its test
"the approved look" and names the numbers, and no other node check fails for it: `run-all.sh`
makes the tests written for the old numbers skip themselves (`LOOK_RETUNED_SKIPS=1`). Once the two
agree, those tests run against the new numbers and say which rule the new look breaks. The browser
checks that depend on a look number (`notes.py`: the note cooldown and the rolls around each odds;
`smoke_quick.py`, `effects_cycle.py` and `haze.py`: the calm rate) read it from the page's `TUNING`
and derive their brackets from it, so a retune never fails them for the number alone.

## Mutation tests

A check that cannot fail proves nothing. The mutation runners break the code in a scratch copy and
the checks must fail. Each runner holds a list of small edits (a guard removed, a number changed, a
sign flipped); for each it copies the page's files, applies the edit to the copy, points the check
at the copy and expects a failure. A mutant that passes is reported as `SURVIVED`: the check does
not cover that edit. An edit whose anchor text no longer exists in the source stops the runner with
`ANCHOR MISSING`: the list needs updating to the code.

They are slow, so they run by hand only and are never part of a gate. `make tests-check` runs
the node runners (a few at a time, `MUTANTS_JOBS`, default 4) and `make tests-check FULL=1` every browser
runner too, one runner after the other; it prints each runner's kills of its mutants and its wall time,
then a summary, and fails when a mutant survives. The browser runners share `mutpool.py`: the pool
(`MUT_WORKERS`, default from the cores and the CPU pressure; each mutant has its own scratch web copy,
daemon and browser), the mutants whose named check measures timing alone after the pool, every mutant the
pool did not kill run again alone (only the alone result counts; a pool kill stands), a baseline that
failed run again and not remembered, a run whose daemon lost the race for its port started again, and the
web gate lock (`/tmp/svolder/web-gate.lock`) held shared around a run and exclusive around a timing one.
`mutate_haze.py` and `mutate_scroll.py` run every mutant alone, and `mutate_smoke.py`, `mutate_notes.py`,
`mutate_sources.py` and `mutate_effects.py` one at a time: their timing bounds flake side by side.

- node: `bash scripts/web-checks/node/mutate_NAME.sh`, `NAME` one of `computer`, `director`, `ember_parts`,
  `model`, `nightdrive`, `notes`, `paper`, `signal`, `sources`. Each is a header and its table; `node/mutate_run.py`
  makes the copy, wants it to pass unmutated, and counts a mutation as caught when a harness fails (a syntax error
  is `BROKEN`, not caught).
- browser: `python3 scripts/web-checks/mutate_NAME.py [name ...]`, `NAME` one of `effects`, `ember`, `haze`,
  `nightdrive`, `notes`, `paper`, `registry`, `scroll`, `signal`, `smoke`, `sources`, `webui`; with no name they run
  every mutant. Each file's header says which check it drives.

A worked example from `node/mutate_model.sh`: the line `Math.exp((-4 * dt) / secs)|Math.exp((-2 *
dt) / secs)` halves the speed of the easing in the copy; `model.mjs` must fail its test "ease:
converges, never overshoots, monotone". A line that survives means a rule without a test.

## Tuning aids

Not checks; run by hand when retuning the look.

- `tune.py key=val ...` serves a copy of the page with `TUNING` values changed and prints the
  resting cloud's numbers at several levels.
- `notes_tune.py [chromium|firefox]` prints the stamp's look in the canvas's own pixels over
  several volume steps.
- `glow_level.py` prints the Glow level's densest pixel as an equivalent alpha, to tune the smoke's
  densest cloud against.
- `soak.py chromium [minutes] [out.json]` runs the smoke untouched for 30 minutes by default and
  compares each five-minute sample with the same minute of `soak-baseline.json`: the frame rate
  within 1 frame a second and the mean alpha within 15 % must hold (exit 1 on a miss or a page
  error); the largest velocity within 25 % is only reported, as a noisy maximum. It is in neither
  gate; run it before a merge that touches a smoke file. It holds the long-run behaviour (haze
  density, frame rate, fluid size) that the gate's 20 s and 40 s reads do not.
- `smoke-baseline.json` is the recorded pace of a stroke that `haze.py` compares against: a stroke
  must last longer and travel further than in that recording. It holds one entry per browser.
  `SMOKE_WEB=<copy of the web dir whose pace is the reference> python3 haze.py chromium --baseline`
  (and `firefox`) records it again; do that only to move the reference on purpose.
  `soak-baseline.json` is the output file of a `soak.py` run (its fourth argument) kept as the
  reference.
