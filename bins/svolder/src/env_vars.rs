// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The `SVOLDER_*` environment variables, in one table, and what `svolder help env` does with
//! it: the terminal listing `main` prints, and the GitHub Markdown table
//! `docs/usage/environment.md` carries between its
//! `<!-- env-table:begin -->`/`<!-- env-table:end -->` markers (kept in sync by `make docs-env`,
//! checked by a test that fails naming it when the two drift).

/// One `SVOLDER_*` variable: its name, who reads it, whether it is for tests and development
/// only, and one sentence of what it does.
struct EnvVar {
    /// The variable's name, e.g. `SVOLDER_TRANSPORT`.
    pub name: &'static str,
    /// Which programs read it, e.g. `"svolder, svolderd"`.
    pub read_by: &'static str,
    /// Whether this is for tests and development rather than everyday use.
    pub dev_only: bool,
    /// What it does: the values it takes, and the default when unset.
    pub what: &'static str,
}

/// Every `SVOLDER_*` variable the workspace reads, in the order `svolder help env` lists them:
/// everyday use first, then the tests-and-development ones. A test in `env_vars.rs`'s own test
/// module scans `bins/`, `crates/`, `scripts/*.sh`, `Makefile` and the Docker files for
/// `SVOLDER_[A-Z0-9_]+` and fails on a name missing here or a row nothing names, so this list
/// cannot drift from the code that reads these variables.
const ENV_VARS: &[EnvVar] = &[
    EnvVar {
        name: "SVOLDER_TRANSPORT",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Where a device verb runs: `auto` (the daemon when it is running, else a direct \
               BlueZ session), `daemon`, `ble`, or `fake`. Default `auto` for `svolder`, `ble` \
               for `svolderd`.",
    },
    EnvVar {
        name: "SVOLDER_NO_START",
        read_by: "svolder",
        dev_only: false,
        what: "`1` or `true` is `--no-start` (`0` or `false` is not): use only a daemon that \
               already answers on the socket, and start no socket unit, no daemon and no direct \
               BlueZ session; exit 3 when none answers. Overrides `--transport`. The GNOME \
               indicator's clicks run with it. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_ADAPTER",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Bluetooth adapter for a direct BlueZ session, by name (`hci0`) or by address. \
               Defaults to the configured `adapter`, else the first adapter BlueZ reports.",
    },
    EnvVar {
        name: "SVOLDER_SOCKET",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Unix socket path to serve or connect to. Defaults to \
               `$XDG_RUNTIME_DIR/svolder.sock`, then `/run/user/<uid>/svolder.sock`, then \
               `/tmp/svolder-<uid>/svolder.sock`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_PROFILE",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Profile the in-process fake device (`--transport fake`) uses. Default \
               `gungnir2-v2`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_UNIT",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Unit id (8 bytes, hex) the fake device reports. Default `0102030405060708`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_MORE",
        read_by: "svolderd",
        dev_only: true,
        what: "More live fake devices beside the first, for `svolderd --transport fake`: \
               `<profile>@<UNIT>`, comma-separated, each answering its own unit id (16 hex \
               digits) with the code `1234` and firmware `3`. The other `SVOLDER_FAKE_*` \
               knobs describe the first device alone, except `SVOLDER_FAKE_SIGNAL`, which \
               plays on every device. The daemon lists a device only when a `[[device]]` \
               block names its unit. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_ADAPTERS",
        read_by: "svolder",
        dev_only: true,
        what: "The adapters `svolder adapters --transport fake` and the TUI's adapter list show: \
               `<name>=<ADDRESS>@<dBm>`, comma-separated (`none` for an adapter that hears \
               nothing), each hearing every configured device at its signal. Unset: one \
               adapter, `hci0`, hearing everything at -60 dBm.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_FIRMWARE",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Firmware version the fake device reports. Default `3`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_PASSPHRASE",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Passphrase the fake device requires: four digits, or `none` for no passphrase. \
               Default `1234`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_FAULTS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "`1` seeds every `Fault` control the chosen profile has as active. Unset by \
               default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_READINGS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Readings the in-process fake device starts with, `key=value` pairs separated by \
               commas: a flag readout by its profile key (`usb_connected=1`, `spdif_locked=1`) \
               and `loudness_strength=<0 to 127>`. An unknown key or a bad value is refused, \
               naming it. Unset by default: every flag readout is off and the loudness strength 0.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_SIGNAL",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "`1` plays a signal on the meters; needs a profile whose meters have a scale, \
               such as `fake-amp`. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_LOKI_REPORTS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Which id the fake Loki Max reports a band on: `full` (the default) is its \
               three-id form, `6.<band>.3`, and `short` the two-id form, `6.<band>`, which a \
               front end reads as the same band. Any other value is refused.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_SILENT_RECALL",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "`1` makes the fake Loki Max set its bands on a device-slot recall without \
               reporting them, as a unit that pushes nothing after a recall would. Unset by \
               default: a recall reports the bands it changed.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_QUIET_SAME",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "`1` makes the fake device report a change only: a Command equal to the value a \
               control holds gets no Status, on every control. Unset by default: every \
               write is reported, a repeat included.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_WALK_MS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Has the fake device's volume walk to the level written, one step each time this \
               many milliseconds pass, and report each step. Unset by default: it is there at \
               once.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_DEAF_MS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Has the fake device ignore a value written within this many milliseconds of its \
               last echo, the report of a step on the way being one. Unset by default: it takes \
               everything.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_SEVER_AFTER_MS",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "Cuts the in-process fake device's first link this many milliseconds after it \
               comes up, the way a device dropping the connection would, so a test can watch \
               a reconnect. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_GONE_AFTER_MS",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "Takes the in-process fake device off the air this many milliseconds after it \
               starts: its link is cut and it is neither heard nor reached again, so a test can \
               watch a device out of reach. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_GONE_FILE",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "A path: the in-process fake device goes off the air, as with \
               `SVOLDER_FAKE_GONE_AFTER_MS`, the moment a file appears there, so a test drops \
               it on its own cue. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_COVER_GONE_AFTER_MS",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, drops the fake player's cover art this many \
               milliseconds after the host service starts, the track staying, so a check can \
               watch a card lose its picture. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_PLAYER_GONE_AFTER_MS",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, makes the fake player quit this many milliseconds \
               after the host service starts, so a check can watch a card go to no player. \
               Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_COVER_GONE_FILE",
        read_by: "svolderd",
        dev_only: true,
        what: "A path: with `SVOLDER_HOST=fake`, the fake player's cover art is dropped, as \
               with `SVOLDER_FAKE_COVER_GONE_AFTER_MS`, the moment a file appears there, so a \
               test drops it on its own cue. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_COVER_NEXT_FILE",
        read_by: "svolderd",
        dev_only: true,
        what: "A path: with `SVOLDER_HOST=fake`, the fake player moves to a second track, with \
               a second cover, the moment a file appears there, so a test changes the track on \
               its own cue. `svolder tui --demo` passes it on to its daemon. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_PLAYER_GONE_FILE",
        read_by: "svolderd",
        dev_only: true,
        what: "A path: with `SVOLDER_HOST=fake`, the fake player quits, as with \
               `SVOLDER_FAKE_PLAYER_GONE_AFTER_MS`, the moment a file appears there, so a test \
               drops it on its own cue. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_ROUTE",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, `changed` makes the fake route alter the signal in every \
               way a route can (the player at 91 % and 44.1 kHz into a sink at 48 kHz and 54 %, \
               the host EQ on, two other sounds mixing, a 16-bit sink under a 32-bit stream and \
               triangular dither), so a check can see a changed path line and a failing config. \
               `no-mpris` keeps the one stream playing after the player is gone (see \
               `SVOLDER_FAKE_PLAYER_GONE_AFTER_MS`), as a sound with no MPRIS player behind it. \
               Unset by default: the route is untouched.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_CONFIG",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, `fail` gives the fake route a PipeWire config that fails \
               the rates, forced rate and filter lines of the config check, so a check can see \
               the failing lines. Unset by default: every line passes.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_CAPTURE",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, `off` gives the fake host no capture: the visualizer's \
               stream reports it unavailable, so a check can see the card say so. Unset by \
               default: the fake host captures synthetic music while a page or a TUI watches.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_HOST_EQ",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, `release` gives the fake computer EQ a chain whose live \
               changes never read back, so a drag is applied when it ends and the view says so; \
               `off` takes `pw-cli` away, so the computer's controls report themselves \
               unavailable. Unset by default: the fake EQ takes live changes.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_COMPUTER_VOLUME",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, the fake computer's volume at the start, in percent \
               (0 to 100). The signal path reads it, so anything but 100 shows as `computer \
               volume N %`. Unset by default: 42.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_TITLE",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, names the fake track in place of `Test Pressing`, so a \
               check (or a look at the phone's folded line) can see a title too long for its \
               room. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_SONG",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, `club` or `broken` gives the fake player that test song \
               to begin with, in place of its one track over an endless loop: music with a quiet \
               opening, builds, drops and breaks, which the two songs take in turns, each with a \
               title, a cover and a length of its own. Only the visualizer hears it; nothing is \
               played. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_BLE_TRACE",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Traces a real BlueZ connect's steps to stderr, one line per step with its \
               elapsed time. Set to anything but empty or `0`; unset by default.",
    },
    EnvVar {
        name: "SVOLDER_HOST",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "`off` keeps `svolder tui` away from the host's own audio for that process, \
               whatever `[tui] host_audio` says: no `wpctl`, no `pw-record`, no `pw-play`, no session bus. \
               `fake` reaches the same nothing for `svolder tui`, which then follows the daemon's \
               fake host if it is joined to one (the demo does). \
               `svolder host eq apply` and `remove` refuse with either set. For `svolderd`, `off` \
               turns the host service off (no player watcher, no `pw-dump`, no cover reads), \
               whatever `[host] enabled` says, and `fake` runs a fake player, a fake route and a \
               bundled cover in its place, for demos and checks, and serves two synthetic virtual \
               speakers sets from a store of its own, `fake-speakers` in the daemon's private \
               runtime directory (never the person's own sets; removed when the daemon stops). \
               Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_MQTT_PASSWORD",
        read_by: "svolderd",
        dev_only: false,
        what: "The MQTT broker's password, in place of `[mqtt] password`, so the password need \
               not sit in the config file. Unset by default; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_MQTT_ENABLED",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Whether the MQTT client runs when `config.toml` has no `[mqtt] enabled` key (an \
               `enabled` in the file wins): `1` turns it on, `0` leaves it off; `true`, `false`, \
               `yes`, `no`, `on` and `off` are read too, and another value is refused by name. \
               The MQTT client also needs a host. Unset by default, which is off; an empty value \
               counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_MQTT_HOST",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The MQTT broker's host when `config.toml` has no `[mqtt] host` (a `host` in the \
               file wins). Unset by default; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_MQTT_PORT",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The MQTT broker's port when `config.toml` has no `[mqtt] port` (a `port` in the \
               file wins), from 1 to 65535; another value is refused by name. Unset by default, \
               which is 1883; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_MQTT_USERNAME",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The MQTT broker's username when `config.toml` has no `[mqtt] username` (a \
               `username` in the file wins). With no username the daemon sends no password \
               either. Unset by default; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_MCP_TOKEN",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The MCP server's bearer token, outranking `[mcp] token_file` and the generated \
               token file; with it set svolder generates nothing and `svolder mcp token --rotate` \
               refuses. Unset by default; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_TOKEN",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The web UI's token, outranking `[web] token_file` and the generated token file; \
               with it set svolder generates nothing and `svolder web token --rotate` refuses. \
               Unset by default; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_LISTEN",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The address `[web]` listens on when `config.toml` has no `listen` key (a `listen` in \
               the file wins), such as `0.0.0.0:8738`. The container image sets it so the page \
               is reached on the host's network. Unset by default, which is loopback; an empty value counts as \
               unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_ENABLED",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Whether the web UI runs when `config.toml` has no `[web] enabled` key (an `enabled` \
               in the file wins): `1` turns it on, `0` leaves it off; `true`, `false`, `yes`, \
               `no`, `on` and `off` are read too, and another value is refused by name. For a \
               container's compose file, which turns the page on with no configuration file \
               written. Unset by default, which is off; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_HTTPS",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Whether the web UI is served over https too when `config.toml` has no `[web] https` \
               key (an `https` in the file wins), read as `SVOLDER_WEB_ENABLED` is. Unset by \
               default, which is off; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_HTTPS_LISTEN",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The address https listens on when `config.toml` has no `https_listen` key (an \
               `https_listen` in the file wins), such as `0.0.0.0:8739`. The container image sets \
               it so https, once turned on, is reached on the host's network. Unset by default, \
               which is loopback; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_WEB_URL",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The address links and QR codes carry when `config.toml` has no `[web] url` (a `url` in \
               the file wins), such as `http://192.168.1.10:8738`. Only a container without host \
               networking, or behind a reverse proxy, needs it. Unset by default; an empty value \
               counts as unset, and a value that is not an http:// or https:// address is refused \
               by name.",
    },
    EnvVar {
        name: "SVOLDER_MCP_LISTEN",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "The address `[mcp]` listens on when `config.toml` has no `listen` key (a `listen` in \
               the file wins), such as `0.0.0.0:8737`. The container image sets it so the server \
               is reached on the host's network. Unset by default, which is loopback; an empty value counts \
               as unset.",
    },
    EnvVar {
        name: "SVOLDER_MCP_ENABLED",
        read_by: "svolder, svolderd",
        dev_only: false,
        what: "Whether the MCP server runs when `config.toml` has no `[mcp] enabled` key (an \
               `enabled` in the file wins), read as `SVOLDER_WEB_ENABLED` is. Unset by default, \
               which is off; an empty value counts as unset.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_SOUNDING",
        read_by: "svolderd",
        dev_only: true,
        what: "With `SVOLDER_HOST=fake`, pauses the fake player and has a fake program sound beside \
               a silent browser tab, so a check can see a program that stands in for a paused \
               player. The value is the name of its stream and ends in the program's own: \
               `Fire x High Life - mpv`, or `A page - Firefox` for a browser, which is shown by \
               its name alone. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_WEB_ASSETS",
        read_by: "svolderd",
        dev_only: true,
        what: "A directory laid out as `bins/svolderd/web/` that the web UI reads its stylesheet, \
               scripts and fonts from on every request, in place of the copies built in: for \
               working on the page without a rebuild (templates still need one). Unset by \
               default.",
    },
    EnvVar {
        name: "SVOLDER_SYSTEMCTL",
        read_by: "svolder, svolderd, make",
        dev_only: true,
        what: "The `systemctl` binary to run, for `daemon install`/`uninstall`, `doctor`'s \
               Daemon check, and the daemon's own startup checks alike. Default `systemctl`.",
    },
    EnvVar {
        name: "SVOLDER_AUTOEQ_URL",
        read_by: "svolderd",
        dev_only: true,
        what: "The `results/` directory the daemon reads AutoEq's index and files from (for `eq \
               search`, `eq import --autoeq`, the TUI's search and the web page's library, which \
               all ask it), in place of AutoEq's repository on raw.githubusercontent.com: a \
               mirror, or a local server in tests. Read once, when the daemon starts. Default is \
               AutoEq's own, or under `SVOLDER_TRANSPORT=fake` (demos, tests) an address nothing \
               listens on, where AutoEq is off and says so; `make demo*` sets AutoEq's own.",
    },
    EnvVar {
        name: "SVOLDER_SPEAKERS_URL",
        read_by: "svolderd",
        dev_only: true,
        what: "The origin (`http://host:port`) the daemon fetches virtual speakers' sets from, \
               in place of the sets' own sources: it replaces the scheme and host of each set's \
               listed address and keeps its path, so a mirror or a local server in tests serves \
               them. Only listed sets are ever asked for, and each download is checked against \
               its pinned checksum. Read once, when the daemon starts. Default is the sets' own \
               sources, or under `SVOLDER_TRANSPORT=fake` (demos, tests) an address nothing \
               listens on, where fetching is off and says so.",
    },
    EnvVar {
        name: "SVOLDER_SCREENSHOTS_AUTOEQ_URL",
        read_by: "make",
        dev_only: true,
        what: "The `results/` directory `make screenshots` downloads its one AutoEq file from, \
               in place of AutoEq's repository on raw.githubusercontent.com: a mirror. Not \
               `SVOLDER_AUTOEQ_URL`, which every test binary points at a dead address. Default \
               is AutoEq's own.",
    },
    EnvVar {
        name: "SVOLDER_WPCTL",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "The `wpctl` binary `svolder tui` reads and sets the host's default sink \
               through (its volume, its mute and its name), `svolder host eq` reads the \
               sinks through, and the daemon reads the default sink through to follow it with \
               its capture (it never sets it). Default `wpctl` on `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_WIREPLUMBER",
        read_by: "svolder",
        dev_only: true,
        what: "The `wireplumber` binary whose `--version` tells `svolder host eq` and \
               `svolder doctor` which WirePlumber this machine has. Default `wireplumber` on \
               `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_PIPEWIRE",
        read_by: "svolder",
        dev_only: true,
        what: "The `pipewire` binary `svolder host eq` runs the computer EQ's filter chain \
               with. Default `pipewire` on `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_HOST_EQ_MANAGER",
        read_by: "svolder",
        dev_only: true,
        what: "What keeps the computer EQ running: `systemd` (a user unit), `process` (a \
               detached `pipewire` and an autostart entry) or `child` (a `pipewire` that ends \
               with the program that started it). Default `child` in a container, else \
               `systemd` when the user manager answers, else `process`.",
    },
    EnvVar {
        name: "SVOLDER_EQ_IDLE_TICKS",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "How many 50 ms ticks nothing must play through the computer EQ's chain, kept as \
               a pass-through after the last of the EQ and crossfeed went off, before the \
               chain is removed (three looks in a row that find nothing playing, a look a second). \
               Default 60 (3 s).",
    },
    EnvVar {
        name: "SVOLDER_PW_RECORD",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "The `pw-record` binary `svolder tui` and the daemon capture the host's default \
               sink's monitor through, for the spectrum and the host level and for the web \
               visualizer; it only ever runs with that sink's node as its target. Default \
               `pw-record` on `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_PW_DUMP",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "The `pw-dump` binary svolderd and the CLI and TUI read the PipeWire graph \
               through, to find the default sink, the followed player's stream, what else plays \
               into the sink and the PipeWire config's settings; it is run read-only. The daemon \
               reads it at once and then every two seconds while a front end that shows the \
               path is connected (a `subscribe` that asked for the host, the event stream of a \
               DAC's web page), every 30 s for a client that only publishes (MQTT), and once for \
               a one-shot `host` request (`svolder host check`, `svolder doctor`, MCP `get_host`, \
               a script); `svolder host check` with `--player`, or with no daemon, reads it \
               itself, once, and a TUI with no daemon every two seconds \
               while its PipeWire config box is open. Default `pw-dump` on `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_ASOUND_DIR",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "A directory read in place of `/proc/asound` for the sound card's facts (the \
               formats `cardN/streamD` offers and the `cardN/pcmDp/subS/hw_params` of the \
               playing device's substream), so a test gives the PipeWire config check a card's \
               files of its own. The files are only read. Default `/proc/asound`.",
    },
    EnvVar {
        name: "SVOLDER_PW_CLI",
        read_by: "svolder, svolderd",
        dev_only: true,
        what: "The `pw-cli` binary that carries the live computer EQ's `set-param` updates, one \
               process held open while the EQ is on; it is only ever given `set-param` lines \
               for the EQ's own node, and with `computer_only` set the PipeWire check runs \
               `pw-cli info 0`. Default `pw-cli` on `PATH`.",
    },
    EnvVar {
        name: "SVOLDER_UNITDIR",
        read_by: "svolder, make",
        dev_only: true,
        what: "Where `daemon install` writes and `daemon uninstall` removes the systemd user \
               units. Default `$XDG_CONFIG_HOME/systemd/user`, else `~/.config/systemd/user`; as root, `/etc/systemd/user`.",
    },
    EnvVar {
        name: "SVOLDER_TEST_PREBUILT",
        read_by: "svolder test suite, make",
        dev_only: true,
        what: "`1` tells the daemon-spawning test helper that `make test`/`make check` already \
               built every workspace binary, so it runs the one on disk. Unset, the helper builds \
               the daemon into `target/test-daemon`, apart from `target/debug`.",
    },
    EnvVar {
        name: "SVOLDER_TUBE_SO_BUILT",
        read_by: "make, the tube plugin's build script",
        dev_only: true,
        what: "A file to embed as the tube stage's LADSPA plugin instead of running the nested \
               build of the shim: for a build that must make the shared object in a step of its \
               own. Unset, the build script builds it. The build reruns when the file changes.",
    },
    EnvVar {
        name: "SVOLDER_TUBE_PLUGIN",
        read_by: "the daemon and the TUI (the computer EQ)",
        dev_only: false,
        what: "The absolute path of a file to load as the tube stage's plugin in place of the one \
               svolder embeds. It is a test hook: it is how the failed-load path and a plugin \
               under development are tried, and a user has no need to set it. The chain names a \
               copy of it under the state directory. A file PipeWire cannot load makes the chain \
               start without the tube stage.",
    },
    EnvVar {
        name: "SVOLDER_TUBE_DLOPEN_FILE",
        read_by: "the tube plugin's load test",
        dev_only: true,
        what: "Another build of the tube plugin (a release container's musl build, say) for \
               `cargo test -p svolder-tube-so` to load and run every test against, in place of \
               the embedded bytes.",
    },
    EnvVar {
        name: "SVOLDER_BLESS",
        read_by: "svolder-ipc test suite",
        dev_only: true,
        what: "`1` makes the panel model's golden-file test write the files under \
               `contrib/gnome-shell/tests/fixtures/` instead of comparing with them. Unset, a \
               drift from the files fails the test.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_CLICK_EXIT",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The exit code the extension tests' fake `svolder` gives a click's command. Unset, 0: the \
               command did what it was asked.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_EXIT",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The exit code the GNOME extension tests' fake `svolder` ends its `panel --json` stream with, after \
               printing the fixture. Unset, the fake stays alive like the real stream.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_FIXTURE",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The fixture file whose lines the extension tests' fake `svolder` prints on `panel --json`.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_LOG",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The file the extension tests' fake `svolder` appends each call's arguments to, one line a \
               call.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_PIDFILE",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The file the extension tests' fake `svolder` writes its process id to, so a test can check \
               that `disable()` left no child.",
    },
    EnvVar {
        name: "SVOLDER_FAKE_STDERR",
        read_by: "the extension tests' fake svolder",
        dev_only: true,
        what: "The line the extension tests' fake `svolder` prints on stderr before it exits with \
               `SVOLDER_FAKE_EXIT`.",
    },
    EnvVar {
        name: "SVOLDER_FIXTURES_DIR",
        read_by: "make gnome-extension-check, the extension tests",
        dev_only: true,
        what: "The folder of panel fixture files the extension's tests read; default \
               `contrib/gnome-shell/tests/fixtures`.",
    },
    EnvVar {
        name: "SVOLDER_HEADLESS_MODE",
        read_by: "the extension's headless load",
        dev_only: true,
        what: "Which case the extension's headless load runs: `ok` (a stream that stays up, the default), \
               `exit3` or `exit0` (a stream that ends), `clickfail` (every click's command fails).",
    },
    EnvVar {
        name: "SVOLDER_HEADLESS_RESULT",
        read_by: "the extension's headless load",
        dev_only: true,
        what: "The file the extension's headless load writes one line per check to.",
    },
    EnvVar {
        name: "SVOLDER_HEADLESS_SHOTS",
        read_by: "the extension's headless load",
        dev_only: true,
        what: "When set, a path prefix: the headless load saves `<prefix>-bar.png` and \
               `<prefix>-menu.png` of the panel and the open menu.",
    },
    EnvVar {
        name: "SVOLDER_HEADLESS_SCALE",
        read_by: "make, scripts",
        dev_only: true,
        what: "`N` makes `make gnome-extension-check` load the GNOME Shell extension on a \
               3840x2160 virtual monitor at scale N, for the pictures of the indicator. Unset by \
               default.",
    },
    EnvVar {
        name: "SVOLDER_HEADLESS_TEXT_SCALE",
        read_by: "make, scripts",
        dev_only: true,
        what: "`N` makes the extension's headless load set the headless shell's own \
               text-scaling-factor to N (a scratch GSettings, never the user's) before it \
               checks the Path line. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_TMP_BASE",
        read_by: "make, scripts",
        dev_only: true,
        what: "The directory the make targets and scripts make their temporary files under; \
               only the helper's self-test and `make host-e2e` (pinned to the default) set it. \
               Default `/tmp/svolder`, which the helper makes 0700 and refuses unless it is a real \
               directory of yours.",
    },
    EnvVar {
        name: "SVOLDER_TMP_LOG",
        read_by: "make, scripts",
        dev_only: true,
        what: "A file the temporary-directory helper appends each path it makes to; `make check` \
               sets it to its manifest, which its last step reads.",
    },
    EnvVar {
        name: "SVOLDER_LAB_SEED",
        read_by: "svolder-host test suite, make",
        dev_only: true,
        what: "The first seed of `make preamp-lab`, the long run of the computer EQ's preamp lab. \
               Default 1000 (`SEED=` on the make line).",
    },
    EnvVar {
        name: "SVOLDER_LAB_RUNS",
        read_by: "svolder-host test suite, make",
        dev_only: true,
        what: "How many sequences `make preamp-lab` runs, from `SVOLDER_LAB_SEED` on. Default \
               5000 (`RUNS=` on the make line).",
    },
    EnvVar {
        name: "SVOLDER_LAB_REUSE_IDS",
        read_by: "svolder-host test suite",
        dev_only: true,
        what: "Set to anything, a single preamp-lab sequence (a `holds` case, `lab_trace`) gives \
               every other new node the id of the node gone before it, as PipeWire may. The \
               blocks of seeds (the short runs and `make preamp-lab`) run both models anyway.",
    },
    EnvVar {
        name: "SVOLDER_LAB_REPAIR_LINES",
        read_by: "svolder-host test suite",
        dev_only: true,
        what: "Set to anything, the preamp lab's check at every boundary between kinds of port \
               in a live line (every profile) also looks at repair lines, the line sent after \
               one failed, was refused or lost, which carries every port in the caller's order. \
               They are skipped by default: they are the documented half-applied-line issue.",
    },
    EnvVar {
        name: "SVOLDER_LAB_OUT",
        read_by: "svolder-host test suite, make",
        dev_only: true,
        what: "The file `make preamp-lab-outcomes` writes every seed's outcome to, one line each \
               (`OUT=` on the make line); it also takes `SVOLDER_LAB_SEED` and `SVOLDER_LAB_RUNS` \
               (default 400).",
    },
    EnvVar {
        name: "SVOLDER_LAB_THREADS",
        read_by: "svolder-host test suite, make",
        dev_only: true,
        what: "How many threads `make preamp-lab-outcomes` runs on. Default 4 (`THREADS=` on the \
               make line).",
    },
    EnvVar {
        name: "SVOLDER_LAB_TRACE",
        read_by: "svolder-host test suite, make",
        dev_only: true,
        what: "Set to anything, `make preamp-lab-outcomes` writes each run's trace (every event, \
               node start and `set-param`) under its outcome line (`TRACE=1` on the make line).",
    },
    EnvVar {
        name: "SVOLDER_WRITE_FIXTURES",
        read_by: "svolderd test suite",
        dev_only: true,
        what: "Set to anything, makes the web view's fixture tests rewrite their files in \
               `scripts/web-checks/node/fixtures/` instead of comparing with them: \
               `tone-curve.json` from the core's numbers (run `SVOLDER_WRITE_FIXTURES=1 cargo \
               test -p svolderd curve_fixture` after the response maths changes). Unset, a stale \
               file fails the test.",
    },
    EnvVar {
        name: "SVOLDER_E2E_BIN_DIR",
        read_by: "e2e.sh",
        dev_only: true,
        what: "Directory holding prebuilt `svolder` and `svolderd` for `make e2e` to drive instead \
               of its own cargo build, such as `target/dist/aarch64`. Unset, the run builds and \
               uses `target/debug`.",
    },
    EnvVar {
        name: "SVOLDER_E2E_ADV_ADAPTER",
        read_by: "e2e.sh",
        dev_only: true,
        what: "Controller `make e2e` advertises the peripheral from; set together with \
               `SVOLDER_E2E_SCAN_ADAPTER`, or leave both unset to auto-detect two qualifying \
               controllers.",
    },
    EnvVar {
        name: "SVOLDER_E2E_SCAN_ADAPTER",
        read_by: "e2e.sh, svolder-ble tests",
        dev_only: true,
        what: "Controller `make e2e` scans and connects from; set together with \
               `SVOLDER_E2E_ADV_ADAPTER`, or leave both unset to auto-detect two qualifying \
               controllers.",
    },
    EnvVar {
        name: "SVOLDER_E2E_UNIT",
        read_by: "e2e.sh, svolder-ble tests",
        dev_only: true,
        what: "Unit id `make e2e` starts the peripheral with. Default `0102030405060708`.",
    },
    EnvVar {
        name: "SVOLDER_E2E_SIGNAL_UNIT",
        read_by: "e2e.sh",
        dev_only: true,
        what: "Unit id `make e2e` starts the signal section's own peripheral with, distinct \
               from `SVOLDER_E2E_UNIT` so a stale BlueZ device object from the peripheral that \
               section stops is never mistaken for the new one. Default `0102030405060709`.",
    },
    EnvVar {
        name: "SVOLDER_E2E_LEGACY",
        read_by: "e2e.sh",
        dev_only: true,
        what: "`1` adds a step to `make e2e` that runs the simulator in its legacy layout and \
               checks it advertises again after a link closes; needs bluetoothd started with \
               `--experimental`. Unset by default.",
    },
    EnvVar {
        name: "SVOLDER_E2E_LEGACY_UNIT",
        read_by: "e2e.sh",
        dev_only: true,
        what: "Unit id that step's peripheral advertises, distinct from the others for the \
               reason `SVOLDER_E2E_SIGNAL_UNIT` gives. Default `010203040506070b`.",
    },
    EnvVar {
        name: "SVOLDER_E2E_KEEP_SIM",
        read_by: "e2e.sh",
        dev_only: true,
        what: "`1` leaves `svolder-sim` running after a failing `make e2e` run instead of \
               stopping it, and prints its pid to kill before the next run.",
    },
    EnvVar {
        name: "SVOLDER_E2E_SIM_PID",
        read_by: "svolder-ble tests",
        dev_only: true,
        what: "The running `svolder-sim`'s pid, exported by `make e2e` so a live test can tell \
               the peripheral apart from other devices on the air.",
    },
];

/// The terminal-width fallback `render_text` wraps to when the crate cannot ask a real
/// terminal — stdout piped or redirected, or the query itself failing.
const FALLBACK_WIDTH: usize = 100;

/// The terminal's column count, from `crossterm`'s own query (already a dependency of this
/// binary, for the TUI), else [`FALLBACK_WIDTH`].
pub fn terminal_width() -> usize {
    crossterm::terminal::size()
        .map(|(columns, _rows)| columns as usize)
        .unwrap_or(FALLBACK_WIDTH)
}

/// Which form `svolder help env` was asked to print.
#[derive(Debug, PartialEq, Eq)]
pub enum Format {
    /// The terminal listing.
    Text,
    /// The GitHub Markdown table.
    Markdown,
}

/// Whether `args` (the command line after the program name) asks for the environment-variable
/// table, and in which form.
///
/// Recognizes exactly `help env` and `help env --markdown`; everything else, including a bare
/// `help`, `help <command>`, and any `help env` followed by something other than `--markdown`
/// alone, is left for clap to parse as it does today. Clap's built-in `help` subcommand rejects
/// a topic it has no subcommand for, which `env` is not, so this table's two forms are
/// intercepted here rather than added to the command tree.
pub fn requested(args: &[String]) -> Option<Format> {
    match args {
        [help, env] if help == "help" && env == "env" => Some(Format::Text),
        [help, env, markdown] if help == "help" && env == "env" && markdown == "--markdown" => {
            Some(Format::Markdown)
        }
        _ => None,
    }
}

/// Word-wrap `text` to `width` columns, never splitting a word; one line, unwrapped, when
/// `width` is `0` (nothing sensible to wrap to).
fn wrap(text: &str, width: usize) -> Vec<String> {
    if width == 0 {
        return vec![text.to_string()];
    }
    let mut lines = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        if line.is_empty() {
            line.push_str(word);
        } else if line.len() + 1 + word.len() <= width {
            line.push(' ');
            line.push_str(word);
        } else {
            lines.push(std::mem::take(&mut line));
            line.push_str(word);
        }
    }
    if !line.is_empty() || lines.is_empty() {
        lines.push(line);
    }
    lines
}

/// One row, `NAME  read by  what it does`, both columns aligned to `name_width`/`read_width`
/// across the whole table and `what` wrapped to `width`, continuation lines indented under its
/// own column.
fn push_row(out: &mut String, var: &EnvVar, name_width: usize, read_width: usize, width: usize) {
    let indent = name_width + 2 + read_width + 2;
    let wrap_width = width.saturating_sub(indent);
    let wrapped = wrap(var.what, wrap_width);
    let mut lines = wrapped.into_iter();
    let name = var.name;
    let read_by = var.read_by;
    let first = lines.next().unwrap_or_default();
    out.push_str(&format!(
        "{name:name_width$}  {read_by:read_width$}  {first}\n"
    ));
    let blank = "";
    for cont in lines {
        out.push_str(&format!("{blank:indent$}{cont}\n"));
    }
}

/// The terminal listing `svolder help env` prints: the everyday variables, then a blank line, a
/// `For tests and development:` heading, and the rest — wrapped to `width` columns.
pub fn render_text(width: usize) -> String {
    let name_width = ENV_VARS.iter().map(|v| v.name.len()).max().unwrap_or(0);
    let read_width = ENV_VARS.iter().map(|v| v.read_by.len()).max().unwrap_or(0);
    let mut out = String::new();
    for var in ENV_VARS.iter().filter(|v| !v.dev_only) {
        push_row(&mut out, var, name_width, read_width, width);
    }
    out.push('\n');
    out.push_str("For tests and development:\n");
    for var in ENV_VARS.iter().filter(|v| v.dev_only) {
        push_row(&mut out, var, name_width, read_width, width);
    }
    out
}

/// One GitHub Markdown table, `Variable | Read by | What it does`.
fn markdown_table(out: &mut String, vars: impl Iterator<Item = &'static EnvVar>) {
    out.push_str("| Variable | Read by | What it does |\n");
    out.push_str("|----------|---------|---------------|\n");
    for var in vars {
        out.push_str(&format!(
            "| `{}` | {} | {} |\n",
            var.name, var.read_by, var.what
        ));
    }
}

/// `svolder help env --markdown`'s output: the same two groups as [`render_text`], each its own
/// GitHub Markdown table. This is byte-for-byte what belongs between `docs/usage/environment.md`'s
/// `<!-- env-table:begin -->`/`<!-- env-table:end -->` markers; `make docs-env` writes it there
/// and a test fails naming that target when the file has drifted from it.
pub fn render_markdown() -> String {
    let mut out = String::new();
    markdown_table(&mut out, ENV_VARS.iter().filter(|v| !v.dev_only));
    out.push('\n');
    out.push_str("**For tests and development:**\n\n");
    markdown_table(&mut out, ENV_VARS.iter().filter(|v| v.dev_only));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_row_is_a_real_svolder_variable_with_every_field_filled_in() {
        for var in ENV_VARS {
            assert!(
                var.name.starts_with("SVOLDER_"),
                "{} does not start with SVOLDER_",
                var.name
            );
            assert!(!var.read_by.is_empty(), "{} names no reader", var.name);
            assert!(
                !var.what.is_empty(),
                "{} says nothing about itself",
                var.name
            );
        }
    }

    #[test]
    fn no_name_repeats() {
        let mut names: Vec<&str> = ENV_VARS.iter().map(|v| v.name).collect();
        let before = names.len();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), before, "a name is listed more than once");
    }

    #[test]
    fn help_env_is_recognized_and_nothing_else_is() {
        let args = |s: &[&str]| s.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(requested(&args(&["help", "env"])), Some(Format::Text));
        assert_eq!(
            requested(&args(&["help", "env", "--markdown"])),
            Some(Format::Markdown)
        );
        assert_eq!(requested(&args(&["help"])), None);
        assert_eq!(requested(&args(&["help", "daemon"])), None);
        assert_eq!(requested(&args(&["env"])), None);
        assert_eq!(requested(&args(&["help", "env", "extra"])), None);
        assert_eq!(requested(&args(&[])), None);
        assert_eq!(requested(&args(&["status"])), None);
    }

    #[test]
    fn wrap_never_splits_a_word_and_never_exceeds_the_width_by_more_than_one_word() {
        let text = "a sentence with a few words longer than the width it wraps to";
        for width in [0, 1, 5, 10, 20, 100] {
            let lines = wrap(text, width);
            let joined = lines.join(" ");
            assert_eq!(joined, text);
        }
    }

    #[test]
    fn render_text_lists_everyday_variables_before_the_development_heading() {
        let text = render_text(FALLBACK_WIDTH);
        let heading_at = text
            .find("For tests and development:")
            .expect("the heading is printed");
        assert!(text.find("SVOLDER_TRANSPORT").unwrap() < heading_at);
        assert!(text.find("SVOLDER_SYSTEMCTL").unwrap() > heading_at);
    }

    #[test]
    fn render_text_still_lists_every_variable_at_a_narrow_width() {
        // A width too narrow for even the two aligned columns falls back to an unwrapped
        // `what` column rather than looping or dropping anything.
        let text = render_text(10);
        for var in ENV_VARS {
            assert!(text.contains(var.name), "{} missing at width 10", var.name);
        }
    }

    #[test]
    fn render_markdown_holds_two_tables_split_on_the_same_groups() {
        let markdown = render_markdown();
        let heading_at = markdown
            .find("For tests and development")
            .expect("the heading is printed");
        assert!(markdown.find("SVOLDER_TRANSPORT").unwrap() < heading_at);
        assert!(markdown.find("SVOLDER_SYSTEMCTL").unwrap() > heading_at);
        assert_eq!(markdown.matches("| Variable | Read by").count(), 2);
    }

    /// This workspace's root: `bins/svolder` sits two directories under it.
    fn workspace_root() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(std::path::Path::parent)
            .expect("bins/svolder sits two levels under the workspace root")
            .to_path_buf()
    }

    /// Every `SVOLDER_[A-Z0-9_]+` token `text` holds, added to `found`.
    fn collect_names(text: &str, found: &mut std::collections::BTreeSet<String>) {
        let bytes = text.as_bytes();
        let mut at = 0;
        while let Some(offset) = text[at..].find("SVOLDER_") {
            let start = at + offset;
            let mut end = start + "SVOLDER_".len();
            while end < bytes.len()
                && (bytes[end].is_ascii_uppercase()
                    || bytes[end].is_ascii_digit()
                    || bytes[end] == b'_')
            {
                end += 1;
            }
            found.insert(text[start..end].to_string());
            at = end;
        }
    }

    /// Every file under `dir` whose extension is `ext`, `target/`, `.git/` and `skip` left out,
    /// scanned into `found` by [`collect_names`]. Silent about a directory it cannot read, since not
    /// every workspace checkout has every directory this test asks for (`scripts/`, say, on a
    /// source archive that dropped it).
    fn scan_dir(
        dir: &std::path::Path,
        ext: &str,
        skip: &std::path::Path,
        found: &mut std::collections::BTreeSet<String>,
    ) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name();
            if name == "target" || name == ".git" {
                continue;
            }
            if path == skip {
                continue;
            }
            if path.is_dir() {
                scan_dir(&path, ext, skip, found);
            } else if path.extension().and_then(|e| e.to_str()) == Some(ext)
                && let Ok(text) = std::fs::read_to_string(&path)
            {
                collect_names(&text, found);
            }
        }
    }

    /// Every `SVOLDER_*` variable the workspace's own sources read is a row in [`ENV_VARS`], and
    /// every row in [`ENV_VARS`] is a variable some source still reads: scans `bins/`,
    /// `crates/`, `scripts/*.sh`, `Makefile`, `Dockerfile` and `docker-compose.yml` for
    /// `SVOLDER_[A-Z0-9_]+` and compares the names against the table, so the two cannot drift —
    /// a new variable with no row, or a row for one nothing reads any more, fails here by name.
    #[test]
    fn every_variable_the_workspace_reads_is_in_the_table_and_every_row_is_read() {
        let root = workspace_root();
        let mut found = std::collections::BTreeSet::new();
        // This file names every row in the table, so a scan of it would find each row read.
        let table_file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/env_vars.rs");
        for dir in ["bins", "crates"] {
            scan_dir(&root.join(dir), "rs", &table_file, &mut found);
        }
        scan_dir(&root.join("scripts"), "sh", &table_file, &mut found);
        for file in ["Makefile", "Dockerfile", "docker-compose.yml"] {
            if let Ok(text) = std::fs::read_to_string(root.join(file)) {
                collect_names(&text, &mut found);
            }
        }

        // Noise the blunt scan cannot tell from a real name: no real variable name ends with
        // `_`, so that catches both this file's own doc comments describing the scan pattern
        // and the `SVOLDER_FAKE_*` wildcard shorthand a few other doc comments use for "every
        // `SVOLDER_FAKE_` variable" — neither names one variable in particular. `SVOLDER_SOCKETS`
        // is a deliberate one-letter-off fixture in
        // `crates/svolder-ipc/src/checks/processes.rs`'s tests, proving the daemon-owner lookup
        // does not match a near-miss name; it is not a variable this workspace reads.
        found.retain(|name| !name.ends_with('_'));
        found.remove("SVOLDER_SOCKETS");

        let table: std::collections::BTreeSet<String> =
            ENV_VARS.iter().map(|v| v.name.to_string()).collect();

        let missing: Vec<&String> = found.difference(&table).collect();
        assert!(
            missing.is_empty(),
            "the workspace reads {missing:?}, which ENV_VARS in bins/svolder/src/env_vars.rs \
             has no row for"
        );

        let unread: Vec<&String> = table.difference(&found).collect();
        assert!(
            unread.is_empty(),
            "ENV_VARS in bins/svolder/src/env_vars.rs has a row for {unread:?}, which nothing \
             in the workspace reads any more"
        );
    }
}
