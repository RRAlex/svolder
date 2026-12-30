# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later

CARGO ?= cargo

# The targets that build the dev or test profile into target/ link with lld when it is installed
# (ld.lld, or a versioned ld.lld-NN; GNU ld otherwise). Not when CI is set (GitHub's runners set
# it) and not with NO_LLD=1. lld is reached through COMPILER_PATH, a directory whose `ld` points at
# it, which gcc's linker driver searches before the system's `ld`: no rustc flag changes.
# COMPILER_PATH is in cargo's fingerprint (the build scripts of ring and psm declare it), so every
# target on the list below sets it the same way and they agree with each other: no target rebuilds
# because of the linker setting. A hand `cargo` run without it rebuilds ring, psm and
# what depends on them once, and `make` then rebuilds them again once. The install, release,
# packaging, docker and release-profile targets are not on the list: they never see lld.
# `make test` runs `cargo test`; with NEXTEST=1 and cargo-nextest installed, `cargo nextest run`
# instead (opt-in: see docs/design/testing.md; not under CI).
LLD := $(if $(or $(CI),$(NO_LLD)),,$(shell for l in ld.lld ld.lld-22 ld.lld-21 ld.lld-20 \
  ld.lld-19; do command -v $$l && break; done 2>/dev/null))
LLD_DIR = $(CURDIR)/target/lld-bin
DEV_TARGETS = test check check-no-bluez check-tests-private clippy build docs-env tui-harness \
  tui-hangup-check speakers-fixtures demo demo-dac demo-amp demo-computer demo-computer-amp \
  demo-safe sim-app screenshots screenshots-kitty mascot-shots vu-shots web-icons vu-golden vu-golden-check \
  paper-shots signal-shots nightdrive-shots voidgarden-shots voidgarden-readme-shots voidgarden-readme-pics web-checks web-checks-cold web-checks-quick \
  web-checks-task web-checks-affected e2e host-e2e host-e2e-bits web-shots ha-shots \
  speakers-catalogue-check
ifneq ($(LLD),)
$(shell mkdir -p "$(LLD_DIR)" 2>/dev/null && ln -sf "$(LLD)" "$(LLD_DIR)/ld" 2>/dev/null)
endif
# A read-only checkout cannot hold the link: GNU ld then, as before.
ifneq ($(and $(LLD),$(shell test -x "$(LLD_DIR)/ld" && echo yes)),)
LLD_TAIL := $(if $(COMPILER_PATH),:$(COMPILER_PATH))
LLD_CP := $(if $(findstring $(LLD_DIR),$(COMPILER_PATH)),$(COMPILER_PATH),$(LLD_DIR)$(LLD_TAIL))
$(DEV_TARGETS): export COMPILER_PATH := $(LLD_CP)
endif
NEXTEST_ON := $(if $(CI),,$(if $(filter 1,$(NEXTEST)),$(shell $(CARGO) nextest --version \
  >/dev/null 2>&1 && echo yes)))
# The web and MCP settings of the caller's environment, which a test run must not see.
UNSET_SERVERS = -u SVOLDER_MCP_TOKEN -u SVOLDER_WEB_TOKEN -u SVOLDER_WEB_ENABLED \
  -u SVOLDER_MCP_ENABLED -u SVOLDER_WEB_LISTEN -u SVOLDER_MCP_LISTEN -u SVOLDER_WEB_URL \
  -u SVOLDER_WEB_HTTPS -u SVOLDER_WEB_HTTPS_LISTEN
TEST_RUN = $(if $(NEXTEST_ON),$(CARGO) nextest run,$(CARGO) test)
NEXTEST_MISSING = $(if $(and $(filter 1,$(NEXTEST)),$(if $(NEXTEST_ON),,x)),echo 'make test: \
  NEXTEST=1 but cargo-nextest is not available (or CI is set); running cargo test';)

PREFIX ?= $(HOME)/.local
BINDIR ?= $(PREFIX)/bin
# The user unit directory when PREFIX is the user's own ~/.local, the system one otherwise.
# Both sides are compared resolved: realpath follows symlinks where the path exists and abspath
# stands in where it does not, so a HOME with a trailing slash, a PREFIX with a `.` or `..` in
# it, and a PREFIX spelled through a symlink to an existing ~/.local all match.
resolved = $(or $(realpath $(1)),$(abspath $(1)))
ifeq ($(call resolved,$(PREFIX)),$(call resolved,$(HOME)/.local))
  UNITDIR ?= $(abspath $(HOME)/.config/systemd/user)
else
  UNITDIR ?= /etc/systemd/user
endif
# The systemctl `svolder daemon install` and `svolder daemon restart` run (they add `--user`
# themselves). `SYSTEMCTL=echo` makes install, install-service and uninstall dry runs that print
# what they would have asked systemd.
SYSTEMCTL ?= systemctl
# Whether `make install` restarts a daemon that is running, so the new build takes over; 0 skips it.
RESTART ?= 1
# Where packaging targets write what they build; the scripts, the Dockerfile and
# .dockerignore name it too, so it is not a setting.
DIST := target/dist
# The static release build's architecture, x86_64 or aarch64. Each has its own musl target, build
# image (packaging/Dockerfile.build, built for that platform and run natively, under QEMU
# user-mode emulation when it is not the host's) and target directory; the bare x86_64 binaries
# go to $(DIST), the aarch64 ones to $(DIST)/aarch64.
# Only the make command line sets it: an ARCH in the environment (amd64, arm64) means something else.
ARCH_GIVEN := $(filter command line,$(origin ARCH))
ARCH := $(if $(ARCH_GIVEN),$(ARCH),x86_64)
ifeq ($(ARCH),x86_64)
PLATFORM := linux/amd64
STATIC_DIR := target/static
STATIC_OUT := $(DIST)
else ifeq ($(ARCH),aarch64)
PLATFORM := linux/arm64
STATIC_DIR := target/static-aarch64
STATIC_OUT := $(DIST)/aarch64
# The bundled C code is built with musl-gcc, as on x86_64 (cc-rs would otherwise pick the glibc
# aarch64-linux-gnu-gcc); outline atomics would call libgcc's __aarch64_ldadd* helpers, which
# libdbus's link lacks.
STATIC_ENV := -e CC_aarch64_unknown_linux_musl=musl-gcc -e CFLAGS_aarch64_unknown_linux_musl=-mno-outline-atomics
else
$(error ARCH must be x86_64 or aarch64)
endif
STATIC_TARGET := $(ARCH)-unknown-linux-musl
BUILD_IMAGE ?= svolder-build:$(ARCH)
# 1 pulls the build image stored on ghcr.io instead of building it (the releases do).
BUILD_IMAGE_PULL ?= 0
# A command in the build container, as the caller's uid, with the checkout at /src and
# CARGO_HOME inside target/static, so nothing it writes is root's or shared with a host build.
IN_BUILD = docker run --rm --platform $(PLATFORM) --user "$$(id -u):$$(id -g)" -v "$(CURDIR)":/src -w /src \
  -e CARGO_HOME=/src/target/static/cargo-home
# The workspace version, which the packages carry.
VERSION := $(shell sed -n 's/^version = "\(.*\)"$$/\1/p' Cargo.toml | head -n 1)
# The last commit's time: every file, package and image the release targets build carries it.
SOURCE_DATE_EPOCH ?= $(shell git log -1 --format=%ct 2>/dev/null)
# 1 lets the release targets build from uncommitted changes, to try the packaging itself; the
# artifacts then carry the last commit's version, time and source, not what they were built from.
ALLOW_DIRTY ?= 0
# The release assets, in $(DIST): `make packages` writes them, packaging/release-files.sh lists
# them in SHA256SUMS (it writes PKGBUILD, SHA256SUMS and RELEASE-NOTES.md; the notes are not an
# asset and SHA256SUMS does not list itself).
ASSETS = svolder_$(VERSION)_amd64.deb svolder_$(VERSION)_arm64.deb svolder-$(VERSION)-1.x86_64.rpm \
  svolder-$(VERSION)-x86_64-linux.tar.gz svolder-$(VERSION)-aarch64-linux.tar.gz \
  svolder-$(VERSION)-source.tar.gz THIRD-PARTY-LICENSES PKGBUILD SHA256SUMS
# What repro-check compares: the assets, the notes and the bare binaries.
ARTIFACTS = svolder svolderd svolder-sim aarch64/svolder aarch64/svolderd aarch64/svolder-sim \
  $(ASSETS) RELEASE-NOTES.md

.PHONY: gate gate-test vu-golden vu-golden-check speakers-fixtures speakers-catalogue-check tmp-snapshot tmp-leak-check tmp-base-test demo-knobs-check help deps deps-build deps-lint deps-check deps-test build docs-env check license-check build-image release-tree 3rdpartylicenses static packages release-files repro-check spdx-check network-check network-check-test unit-check workflow-check audit test safety-tests docs-check docs-check-merge routes-doc-check fmt fmt-check clippy clean clean-all clean-rust demo demo-safe demo-dac demo-amp demo-computer demo-computer-amp screenshots mascot-shots vu-shots web-icons rate-check rate-check-test release-notes-test release-dry-run web-shots ha-shots gnome-shots web-snippets tests-check theme-css-check tui-hangup-check tui-harness web-checks web-unwired web-checks-cold web-checks-quick web-checks-task web-touched web-checks-affected gate-fails paper-shots signal-shots nightdrive-shots voidgarden-readme-shots voidgarden-readme-pics e2e host-e2e host-e2e-bits preamp-lab preamp-lab-outcomes loudness-fit sim-app sim-app-test docker install install-service uninstall install-gnome-extension uninstall-gnome-extension gnome-extension-check help-check check-no-bluez check-tests-private

##@ Start
demo-knobs-check: ## Fail if the env line the demos start with does not run
	@$(DEMO_KNOBS) true || { echo "demo-knobs-check: make demo*'s env line does not run" >&2; exit 1; }
	@$(DEMO_KNOBS:-u SVOLDER_FAKE_PROFILE=SVOLDER_FAKE_PROFILE=fake-amp) true || { echo "demo-knobs-check: the env line with PROFILE does not run" >&2; exit 1; }
	@echo "demo-knobs-check: the demos' env line runs"

##@ Try it
##@ Install
.PHONY: voidgarden-vj-sim
#: A simulated evening of the live VJ over the song fixtures, one line per event (time, part, event,
#: kind, the surprise budget's tokens): the tuning harness of the surprise numbers (`TUNING` in
#: vj/surprise.js). `make voidgarden-vj-sim ARGS='--hours 2 --motion calm --tune momentMeanS=20'`.
voidgarden-vj-sim: ## Void Garden's VJ: print a simulated evening's timeline
	@node scripts/voidgarden-vj-sim.mjs $(ARGS)

.PHONY: song-parts
#: The fake host's test songs (SVOLDER_FAKE_SONG) through the real analyser and Void Garden's own feed: the parts, drops,
#: breaks, bar lines and tempo the page finds beside the parts as written. `make song-parts ARGS=--trace` prints every
#: bar. The frames stay in target/song-parts.
song-parts: deps-build ## What Void Garden hears of the fake host's test songs
	@mkdir -p target/song-parts
	@SONG_FRAMES="$(CURDIR)/target/song-parts" $(CARGO) test -q -p svolderd --bin svolderd -- --ignored --exact --nocapture host::song::tests::write_the_songs_frames
	@node scripts/web-checks/song-parts.mjs target/song-parts/club.jsonl target/song-parts/broken.jsonl $(ARGS)

##@ Check
##@ Long checks (not part of check)
#: Closes a pty on `svolder add` at a daemon walk's name step (a hangup, as a closed terminal
#: window is) against a fake daemon in temp homes, and fails unless the client leaves as a
#: cancelled walk (130 or SIGHUP's own death) and never by SIGABRT. Then closes the window of a
#: shell that runs `svolder tui`, `svolder setup` and the demo, which must leave with 0 and nothing
#: behind. Needs python3 and bash only.
tui-hangup-check: deps-build ## A closed terminal: no abort, a clean end
	@$(CARGO) build -p svolder -p svolderd
	@python3 scripts/tui-hangup-check.py 6

#: Starts the real `svolder tui --demo` (fake device, its own daemon, no host audio, no network) in
#: a pseudo-terminal under temporary homes and drives it through the vt100 screen parser: start-up
#: bytes and the terminal's answers, the Web UI box, Now playing, the mouse, a resize, quit. The
#: cases are `#[ignore]`d in bins/svolder/tests/tui_pty, so `cargo test` stays fast. Needs nothing
#: beyond the build.
tui-harness: deps-build ## The real TUI in a pty: start-up, keys, mouse, resize, quit
	@$(CARGO) build --workspace
	@. scripts/tmp-base.sh; scratch=$$(svtmp_dir svh) || exit 1; \
	trap 'rm -rf "$$scratch"' EXIT; \
	env $(UNSET_SERVERS) -u SVOLDER_MQTT_ENABLED \
	  -u SVOLDER_MQTT_HOST -u SVOLDER_MQTT_PORT -u SVOLDER_MQTT_USERNAME -u SVOLDER_MQTT_PASSWORD \
	  TMPDIR="$$scratch" \
	  SVOLDER_AUTOEQ_URL=http://127.0.0.1:9/ SVOLDER_SPEAKERS_URL=http://127.0.0.1:9/ SVOLDER_TEST_PREBUILT=1 \
	  $(CARGO) test -p svolder --test tui_pty -- --ignored || exit $$?; \
	left=$$(find "$$scratch" -mindepth 1 -maxdepth 1 -exec basename {} \;); \
	if [ -n "$$left" ]; then \
	  echo 'make tui-harness: the cases left these in their temporary directory:' >&2; \
	  echo "$$left" | sed 's/^/  /' >&2; \
	  exit 1; \
	fi

#: Checks that the web tests catch a deliberate break: every web mutant runner, one after the other,
#: with its kills and wall time, then a summary; fails when a mutant survives. Slow, by hand only,
#: never a gate. FULL=1 adds the browser ones, many hours. The node runners take seconds to a few
#: minutes. The browser runners run their mutants in a pool (MUT_WORKERS, default from the cores and
#: the CPU pressure), timing mutants alone, and re-run every mutant the pool did not kill alone: only
#: that result counts.
#: Needs node and python3; FULL=1 also the browser checks (a built svolderd, Chromium).
#: FULL=1|0   also run the browser runners (default 0: the node ones only)
#: MUT_WORKERS=<number>   workers of each browser runner (default from the cores and CPU pressure)
tests-check: ## Check the web tests catch a deliberate break (by hand)
	@bash scripts/web-checks/mutants.sh $(if $(filter 1,$(FULL)),--full)

#: A report, never a gate: the web exports no other product file imports.
web-unwired: ## List web exports nothing imports (a report)
	@python3 -I scripts/web-unwired.py

##@ Pictures and generated docs
#: Regenerates crates/svolder-speakers/tests/fixtures (committed; CI never needs h5py) and tests them.
#: Needs python3-h5py.
speakers-fixtures: deps-build ## Rewrite the synthetic SOFA fixtures and test them
	@python3 -c 'import h5py' 2>/dev/null || { echo "speakers-fixtures: python3-h5py is not installed; install it with: sudo apt install python3-h5py"; exit 1; }
	@python3 scripts/speakers/make-sofa-fixtures.py crates/svolder-speakers/tests/fixtures
	@$(CARGO) test -p svolder-speakers --test sofa_fixtures

#: Network: fetches every catalogue set once (the release check; never in `make check`).
#: ID=<id>   only that set
#: Checks each set's checksum and its conversion.
speakers-catalogue-check: deps-build ## Fetch every catalogue set (network)
	@sh scripts/speakers/catalogue-check.sh $(ID)

#: Prints the constants pinned in crates/svolder-host/src/eq/loudness.rs; needs python3 with numpy.
loudness-fit: ## Fit the loudness stage's constants to ISO 226:2003
	@python3 -c 'import numpy' 2>/dev/null || { echo "loudness-fit: python3-numpy is not installed; install it with: sudo apt install python3-numpy"; exit 1; }
	@python3 -I scripts/loudness-fit.py

##@ Release builds (docker)
##@ Clean

##@ Start
#: Give T=<target> to show that target's details and settings.
help: ## This list; make help T=<target> for one target's details
	@sh scripts/make-help.sh Makefile $(T)

# Fails if a summary would not fit `make help`'s one line, or a #: line has no target below it.
help-check:
	@sh scripts/make-help.sh --check Makefile

# deps-build, deps-lint and deps-check run first in the targets that build, lint or check on this
# host: they stop before cargo starts when something is missing, and print nothing otherwise.
#: Checks the tools and libraries the build and `make check` need, and prints the command that
#: installs what is missing.
deps: ## Check the build's tools; name the command to install them
	@CARGO=$(CARGO) sh scripts/build-deps.sh check

deps-build:
	@CARGO=$(CARGO) sh scripts/build-deps.sh --quiet build

deps-lint:
	@CARGO=$(CARGO) sh scripts/build-deps.sh --quiet lint

deps-check:
	@CARGO=$(CARGO) sh scripts/build-deps.sh --quiet check

deps-test:
	@sh scripts/build-deps-test.sh

build: deps-build ## Build every crate
	$(CARGO) build --workspace

# The block between the markers is generated, not hand-written: this target is the only
# thing that should touch it, from whatever the just-built binary's own table says now.
##@ Pictures and generated docs
#: Rewritten from the built binary's own list of environment variables.
docs-env: deps-build ## Rewrite docs/usage/environment.md's variable table
	$(CARGO) build -q -p svolder
	awk '/<!-- env-table:begin -->/ { print; system("SVOLDER_HOST=off target/debug/svolder help env --markdown"); skip=1; next } /<!-- env-table:end -->/ { skip=0 } !skip' docs/usage/environment.md > docs/usage/environment.md.new
	mv docs/usage/environment.md.new docs/usage/environment.md

##@ Check
# Every temporary file the targets and scripts make outside the checkout lives under /tmp/svolder,
# made through scripts/tmp-base.sh, which refuses a base that is a link, not a directory or not
# yours. make check empties a manifest (tmp-snapshot), every directory made is appended to it, and
# the last step fails on a listed path that still exists.
TMP_LOG := $(CURDIR)/target/tmp-svolder.made
check: export SVOLDER_TMP_LOG = $(TMP_LOG)
.NOTPARALLEL: check

tmp-snapshot: ## Empty the manifest of a make check run's temp dirs
	@mkdir -p target; : > "$(TMP_LOG)"

tmp-leak-check: ## Fail if the run left a /tmp/svolder directory behind
	@[ -f "$(TMP_LOG)" ] || { echo 'tmp-leak-check: no manifest; run make tmp-snapshot first' >&2; exit 1; }; \
	left=''; \
	while IFS= read -r p || [ -n "$$p" ]; do \
	  if [ -e "$$p" ] || [ -L "$$p" ]; then left="$$left\n  $$p"; fi; \
	done < "$(TMP_LOG)"; \
	if [ -n "$$left" ]; then \
	  printf 'tmp-leak-check: the run left these under /tmp/svolder:%b\n' "$$left" >&2; \
	  exit 1; \
	fi; \
	echo 'tmp-leak-check: every temporary directory the run made is gone'

#: The key and stamp logic of make gate on a throwaway git repository: same tree reused, a listed
#: path, a dirty tree or GATE_FRESH=1 rerun, a failure leaves no stamp.
gate-test: ## Self-test of make gate's reuse keys and stamps
	@bash scripts/gate/gate-test.sh

#: The base of scripts/tmp-base.sh and scripts/tmp_base.py on planted bases (link, file, foreign
#: owner, wrong mode), under a scratch directory of its own.
tmp-base-test: ## Self-test of the /tmp/svolder base helper
	@sh scripts/tmp-base-test.sh

# The tests run once where dbus-daemon can give them a bus with no BlueZ, which is what the
# release runner has; without it they run on the system bus and check-no-bluez follows.
CHECK_TESTS := $(if $(shell command -v dbus-daemon 2>/dev/null),check-tests-private,test check-no-bluez)

#: Format check, lints, safety tripwire, docs check, licence check, SPDX header check, network check, systemd unit check, workflow
#: check, web mutation snippets and the web gate's own self-tests, theme CSS check, rate-check parser self-test, build-deps self-test, sim-app preflight self-test,
#: tests (once, on a private bus with no BlueZ when dbus-daemon is installed; otherwise on the
#: system bus, then on a private one), the /tmp/svolder base helper and its leak check, and this
#: help's own check, and the VU needle's golden file against the engine.
check: tmp-snapshot tmp-base-test gate-test deps-check demo-knobs-check fmt-check clippy safety-tests docs-check license-check spdx-check network-check unit-check workflow-check web-snippets theme-css-check routes-doc-check rate-check-test network-check-test release-notes-test deps-test sim-app-test help-check vu-golden-check $(CHECK_TESTS) tube-fit-check tube-plugin-check tmp-leak-check ## Everything a commit must pass (make help T=check)

# The tube types' constants are fitted to datasheet rows by an example of the DSP crate; the fitted
# file is generated, and tube-fit-check fails when a rerun gives a different one.
.PHONY: tube-fit tube-fit-check
#: Reads crates/svolder-tube/data/tubes.toml, fits the Koren-form triode equation of each type by
#: Levenberg-Marquardt and prints the fit table.
tube-fit: ## Refit the tube types to the datasheet rows
	$(CARGO) run -q -p svolder-tube --example fit_tubes

#: Refits in memory and compares with the committed src/tubes_fitted.rs by value (1e-4 relative, rms 0.01).
tube-fit-check: ## Fail when tubes_fitted.rs differs from a fresh fit
	@$(CARGO) run -q -p svolder-tube --example fit_tubes -- --check crates/svolder-tube/src/tubes_fitted.rs > /dev/null

license-check: deps-check ## Fail on a licence not compatible with GPL-3.0-or-later
	CARGO=$(CARGO) python3 scripts/check-licenses.py --self-test
	CARGO=$(CARGO) python3 scripts/check-licenses.py

##@ Release builds (docker)
#: Builds packaging/Dockerfile.build locally; BUILD_IMAGE_PULL=1 pulls the stored image
#: (packaging/build-image.sh) instead, and never builds; it fails when ghcr.io lacks it.
build-image: ## Build the release build container (or pull the stored one)
ifeq ($(BUILD_IMAGE_PULL),1)
	bash packaging/build-image.sh pull $(PLATFORM:linux/%=%) $(BUILD_IMAGE)
else
	docker build $(if $(CI),--progress=plain,-q) --platform $(PLATFORM) \
	  -f packaging/Dockerfile.build -t $(BUILD_IMAGE) packaging
endif

# A release artifact names a commit: its version, its time and its source tarball.
release-tree:
	@[ -n "$(SOURCE_DATE_EPOCH)" ] || { echo "release builds need a git checkout: the version's time and the source tarball come from the last commit"; exit 1; }
	@[ "$(ALLOW_DIRTY)" = 1 ] || [ -z "$$(git status --porcelain)" ] \
	  || { echo "release builds need a clean tree: commit first (ALLOW_DIRTY=1 tries the packaging anyway)"; exit 1; }

#: The licences of everything inside the binaries, gathered in the release container.
3rdpartylicenses: build-image ## Write target/dist/THIRD-PARTY-LICENSES
	$(IN_BUILD) $(BUILD_IMAGE) packaging/third-party-licenses.sh

# Its own target directory keeps the musl build apart from the host's and each architecture's apart.
# CARGO_PROFILE_RELEASE_TRIM_PATHS keeps the container's source, registry and build folders out of
# the binaries. It is set here and not in Cargo.toml, which Cargo 1.93, the minimum, would reject.
# svolderd carries the day it was built, so the build is given the commit's: one commit, one binary.
#: ARCH=x86_64|aarch64   the architecture (default x86_64); aarch64 goes into target/dist/aarch64
static: build-image ## Static svolder, svolderd, svolder-sim into target/dist
	$(IN_BUILD) $(STATIC_ENV) -e CARGO_PROFILE_RELEASE_TRIM_PATHS=object -e SOURCE_DATE_EPOCH=$(SOURCE_DATE_EPOCH) $(BUILD_IMAGE) cargo auditable build --release --locked --target $(STATIC_TARGET) --target-dir $(STATIC_DIR) \
	  -p svolder -p svolderd -p svolder-sim -p svolder-tube-so # each arch's plugin .so is built, for tube-plugin-check
	mkdir -p $(STATIC_OUT)
	install -m755 $(addprefix $(STATIC_DIR)/$(STATIC_TARGET)/release/,svolder svolderd svolder-sim) $(STATIC_OUT)/

# One architecture's packages: the .deb and the binary tarball, and for x86_64 also the .rpm and
# the source tarball (`git archive` of the last commit, to which the container adds the vendored
# crates). The static binaries and THIRD-PARTY-LICENSES come first; the licence file does not
# depend on the architecture.
ifeq ($(ARCH_GIVEN),)
#: Both architectures' .deb, .rpm and tarballs, the source tarball, then PKGBUILD, SHA256SUMS and
#: RELEASE-NOTES.md. Needs a git checkout.
#: ARCH=x86_64|aarch64   that architecture's packages alone (default: both, then PKGBUILD, sums, notes)
packages: release-tree ## Every release package into target/dist
	$(MAKE) packages ARCH=x86_64
	$(MAKE) packages ARCH=aarch64
	$(MAKE) release-files
else
packages: release-tree static 3rdpartylicenses
	git archive --format=tar --prefix=svolder-$(VERSION)/ -o target/source.tar HEAD
	$(IN_BUILD) -e SOURCE_DATE_EPOCH=$(SOURCE_DATE_EPOCH) $(BUILD_IMAGE) packaging/package.sh $(VERSION) target/source.tar $(ARCH)
endif

# What combines the two architectures: PKGBUILD, SHA256SUMS (last) and RELEASE-NOTES.md.
#: Written from both architectures' packages; `make packages` without ARCH runs it.
release-files: ## PKGBUILD, SHA256SUMS, RELEASE-NOTES.md in target/dist
	@sh packaging/release-files.sh $(VERSION)

# Builds the packages, installs the .deb in a throwaway container and starts the release image
# with the compose file a release attaches; its containers and image are named
# svolder-dryrun-<random>.
#: About 4 minutes with the build images and crates cached, about 20 cold, nearly all of it
#: `make packages`. Needs Docker and a clean tree (ALLOW_DIRTY=1 to try it anyway).
#: SKIP_PACKAGES=1   reuse target/dist instead of building the packages
release-dry-run: ## Dry-run a release: packages, .deb, container first run
	@MAKE="$(MAKE)" ALLOW_DIRTY=$(ALLOW_DIRTY) SKIP_PACKAGES=$(SKIP_PACKAGES) bash scripts/release-dry-run.sh

# The second build starts from empty musl target directories (the crates stay downloaded),
# so every artifact is built again and checked against the first one's sha256.
#: Both architectures: about 13 minutes with the arm64 image and the crates cached, about 40 cold.
repro-check: ## Build the release twice; fail if any file differs
	$(if $(ARCH_GIVEN),$(error repro-check covers both architectures: leave ARCH unset))
	$(MAKE) -s packages
	sha256sum $(addprefix $(DIST)/,$(ARTIFACTS)) > target/repro.sha256
	rm -rf target/static/x86_64-unknown-linux-musl target/static/release target/static-aarch64/aarch64-unknown-linux-musl target/static-aarch64/release target/package
	$(MAKE) -s packages
	sha256sum -c target/repro.sha256 || { echo "repro-check: differs; compare with diffoscope"; exit 1; }
	@echo "repro-check: every artifact is the same on a second build"

##@ Check
#: The indicator's gjs tests, then the zip, then one real GNOME Shell load of it in a headless shell
#: with its own HOME and a fake svolder. Skips the load, with a line saying so, when
#: gnome-shell-test-tool is missing; skips everything when gjs is.
gnome-extension-check: ## Test the GNOME indicator: gjs tests, pack, headless load
	@sh scripts/gnome-extension.sh check

spdx-check: deps-check ## Fail if a source file lacks its SPDX header
	@files=$$(git ls-files) || { echo "spdx-check: git ls-files failed; this check needs a git checkout"; exit 1; }; \
	files=$$(echo "$$files" | grep -E '\.rs$$|\.toml$$|\.ya?ml$$|^Dockerfile|^scripts/|^systemd/|^packaging/|^Makefile$$|^flake\.nix$$|^contrib/gnome-shell/.*\.(js|css)$$|^contrib/gnome-shell/tests/fake-svolder$$|^bins/svolderd/templates/.*\.html$$|^bins/svolderd/web/.*\.(css|js|svg)$$' | grep -v '^bins/svolderd/web/themes/ember/htmx\.min\.js$$' | grep -v '^bins/svolderd/web/themes/voidgarden/vendor/'); \
	if [ -z "$$files" ]; then echo "spdx-check: no source files found; this check needs a git checkout"; exit 1; fi; \
	echo "$$files" | tr '\n' '\0' | xargs -0 sh scripts/spdx-check.sh || exit 1; \
	echo "spdx-check: $$(echo "$$files" | wc -l) files carry the SPDX headers"

NETWORK_CHECK_PKG ?= svolder
#: svolderd is the only process that reaches the internet: `svolder` links no HTTP client or TLS.
network-check: ## Fail if the svolder client binary links ureq or rustls
	@# `cargo tree -i` prints the package's dependents when svolder links it, and says "nothing to
	@# print" (another crate of the workspace has the package) or "did not match any packages"
	@# (none has) when it does not. Fail closed: a clean answer is one of those two, and anything
	@# else (a dependent line, a new wording, any other cargo failure) fails the check.
	@for crate in ureq rustls; do \
	  out=$$($(CARGO) tree -p $(NETWORK_CHECK_PKG) -e normal -i $$crate 2>&1); code=$$?; \
	  if echo "$$out" | grep -qE "^$$crate v"; then \
	    echo "network-check: $(NETWORK_CHECK_PKG) links $$crate (only svolderd may reach the internet):"; echo "$$out" | grep -E "^(ureq|rustls) "; exit 1; \
	  fi; \
	  if ! echo "$$out" | grep -qE "nothing to print|did not match any packages"; then \
	    echo "network-check: cargo tree gave an answer this check does not know as clean (exit $$code):"; echo "$$out"; exit 1; \
	  fi; \
	done; \
	echo "network-check: $(NETWORK_CHECK_PKG) links no ureq and no rustls"

#: svolderd links both crates, so network-check must fail on it: proves the check can fail.
network-check-test: ## Prove network-check can fail (on svolderd)
	@if $(MAKE) --no-print-directory network-check NETWORK_CHECK_PKG=svolderd >/dev/null 2>&1; then \
	  echo "network-check-test: network-check passed on svolderd, which links ureq and rustls: it cannot fail"; exit 1; \
	fi; \
	echo "network-check-test: network-check fails on svolderd, as it must"

UNIT_SRC ?= systemd
UNIT_DOC ?= docs/usage/daemon.md
#: The shipped units, with the placeholders filled in, verify offline.
unit-check: ## Fail if a shipped systemd unit does not verify
	@# The drop-in's settings lines (comment and blank lines left out) must equal those of the
	@# fenced block after the `<!-- drop-in` marker in $(UNIT_DOC).
	@want=$$(grep -v -e '^#' -e '^$$' $(UNIT_SRC)/svolderd-filesystem.conf); \
	have=$$(awk '/^<!-- drop-in/{m=1;next} m&&/^```/{if(f){exit}f=1;next} m&&f' $(UNIT_DOC) | grep -v -e '^#' -e '^$$'); \
	if [ -z "$$have" ] || [ "$$want" != "$$have" ]; then echo "unit-check: the drop-in block in $(UNIT_DOC) differs from $(UNIT_SRC)/svolderd-filesystem.conf"; exit 1; fi; \
	echo "unit-check: the docs' drop-in block matches the file"
	@if ! command -v systemd-analyze >/dev/null 2>&1; then echo "unit-check: SKIPPED (systemd-analyze not found)"; exit 0; fi; \
	mkdir -p target; d=$$(mktemp -d target/unit-check.XXXXXX) || exit 1; \
	mkdir -p "$$d/bin" "$$d/plain" "$$d/dropin/svolderd.service.d" && printf '#!/bin/sh\n' > "$$d/bin/svolderd" && chmod +x "$$d/bin/svolderd"; \
	for unit in svolderd.service svolderd.socket; do \
	  sed -e "s|__BINDIR__|$$PWD/$$d/bin|g" -e 's|__SOCKET__|%t/svolder.sock|g' $(UNIT_SRC)/$$unit > "$$d/plain/$$unit"; \
	done; \
	cp "$$d/plain/svolderd.service" "$$d/plain/svolderd.socket" "$$d/dropin/"; \
	cp $(UNIT_SRC)/svolderd-filesystem.conf "$$d/dropin/svolderd.service.d/filesystem.conf"; \
	status=0; : > "$$d/shown"; \
	for dir in plain dropin; do \
	  out=$$(systemd-analyze --user verify "$$PWD/$$d/$$dir/svolderd.service" "$$PWD/$$d/$$dir/svolderd.socket" 2>&1); s=$$?; \
	  if [ $$s -ne 0 ]; then status=$$s; echo "$$out"; fi; \
	  echo "$$out" | grep -E 'svolderd|unit-check\.' >> "$$d/shown"; \
	done; \
	if [ -s "$$d/shown" ]; then cat "$$d/shown"; status=1; fi; \
	rm -r "$$d"; \
	if [ $$status -ne 0 ]; then echo "unit-check: systemd-analyze verify failed or warned about our units ($$status)"; exit 1; fi; \
	echo "unit-check: the units verify, plain and with the filesystem drop-in"

#: The menu button, its menu and the picker belong to the frame: a theme dresses them with the
#: --frame-* tokens only.
#: Also fails when a theme leaves a colour token of the frame unset in a scheme it lists, or the
#: frame's sheet turns to its phone layout at another width than the core's PHONE_MAX_PX.
theme-css-check: ## Fail if a theme styles the frame's own parts
	@python3 -I scripts/theme-css-check.py --self-test
	@python3 -I scripts/theme-css-check.py

#: Fails if a workflow could start by itself (any trigger but workflow_dispatch and a v* tag push),
#: uses an action not pinned to a commit SHA, or runs a make target that does not exist.
workflow-check: ## Fail on a GitHub workflow that is unsafe or broken
	python3 -I scripts/workflow-check.py --self-test
	python3 -I scripts/workflow-check.py

#: Needs the network (it fetches the RustSec advisory database and writes it to
#: ~/.cargo/advisory-db) and cargo-audit, so it is not part of `make check`. The two known
#: unmaintained warnings are allowed by id: paste (RUSTSEC-2024-0436, via nalgebra) and ttf-parser
#: (RUSTSEC-2026-0192, via ab_glyph); any other advisory or warning fails.
audit: ## Fail on an advisory in Cargo.lock (needs network)
	@$(CARGO) audit --version >/dev/null 2>&1 || { echo "audit: cargo-audit is not installed: cargo install --locked cargo-audit" >&2; exit 1; }
	$(CARGO) audit --deny warnings --ignore RUSTSEC-2024-0436 --ignore RUSTSEC-2026-0192

# SVOLDER_TEST_PREBUILT: this one cargo invocation builds every binary in the workspace
# before it runs a test, so a test that needs a sibling binary uses the one on disk. Without it
# the daemon a test spawns is built into target/test-daemon, a directory of its own: bins/svolder
# enables tokio/test-util as a dev-dependency, which this workspace build unifies into
# svolderd's tokio and a single-package `cargo build -p svolderd` does not, so the two are
# different artifacts, and sharing target/debug/svolderd would relink the one svolderd's own
# suite spawns.
# The suite runs with the config, state, data and cache homes beside a TMPDIR of its own, with
# SVOLDER_WIREPLUMBER naming a program that is not there (no test runs the host's WirePlumber)
# and without SVOLDER_MCP_TOKEN and SVOLDER_WEB_TOKEN, so a test that reaches for the user's real
# files (the MCP token under $XDG_STATE_HOME, say) finds a scratch copy instead, whatever the
# test does. The homes are not under TMPDIR, so each unit-test binary pins its own under it
# (svolder/unit-*). HOME stays as it is: cargo finds its registry through it. The run fails
# naming whatever a test left in TMPDIR, apart from the `svolder` directory, and in that directory
# apart from those pinned homes. The scratch directory
# has a short fixed prefix so the longest test socket path stays under the 108 bytes a socket
# address holds.
##@ Start
#: Runs the workspace's tests in a scratch home. Another selection leaves SVOLDER_TEST_PREBUILT unset,
#: since it builds only that crate's binaries. Links with lld when installed (not under CI; NO_LLD=1
#: turns it off); NEXTEST=1 runs cargo-nextest instead of cargo test (one line says when it cannot).
#: T=<cargo-args>   what cargo tests, such as '-p svolder-host' (default --workspace --all-features)
test: deps-build ## Run all tests
	@. scripts/tmp-base.sh; scratch=$$(svtmp_dir sv) || exit 1; \
	trap 'rm -rf "$$scratch"' EXIT; \
	mkdir "$$scratch/t" || exit 1; \
	$(NEXTEST_MISSING) \
	env $(UNSET_SERVERS) TMPDIR="$$scratch/t" \
	  XDG_CONFIG_HOME="$$scratch/config" \
	  XDG_STATE_HOME="$$scratch/state" \
	  XDG_DATA_HOME="$$scratch/data" XDG_CACHE_HOME="$$scratch/cache" SVOLDER_WIREPLUMBER="$$scratch/no-wireplumber" \
	  SVOLDER_AUTOEQ_URL=http://127.0.0.1:9/ SVOLDER_SPEAKERS_URL=http://127.0.0.1:9/ $(if $(T),,SVOLDER_TEST_PREBUILT=1) $(TEST_RUN) $(or $(T),--workspace --all-features) \
	  || exit $$?; \
	left=$$( { find "$$scratch/t" -mindepth 1 -maxdepth 1 ! \( -name svolder -type d \) -exec basename {} \;; \
	  find "$$scratch/t/svolder" -mindepth 1 -maxdepth 1 ! -name 'unit-*' -exec basename {} \; 2>/dev/null; } ); \
	if [ -n "$$left" ]; then \
	  echo 'make test: tests left these in their temporary directory:' >&2; \
	  echo "$$left" | sed 's/^/  /' >&2; \
	  exit 1; \
	fi

##@ Check
#: make check's tests on a private system bus with no BlueZ, as the release runner has. Starts a
#: private D-Bus daemon with no BlueZ on it, points DBUS_SYSTEM_BUS_ADDRESS at it and
#: runs `make test`, so a test that assumes BlueZ answers fails here as it does on the release
#: runner, which has a system bus and no BlueZ. Needs dbus-daemon. Skipped, with a line saying
#: why, when the system bus already has no BlueZ (running or startable: scripts/bus-has-bluez.sh
#: exits 1), since `make test` just ran under exactly those conditions; a bus that cannot be
#: asked gets the run.
check-no-bluez: ## make test on a bus with no BlueZ (skipped if none)
	@sh scripts/bus-has-bluez.sh; rc=$$?; \
	if [ $$rc -eq 1 ]; then \
	  echo 'make check-no-bluez: skipped, the system bus has no BlueZ (running or startable), so make test already ran without it'; \
	  exit 0; \
	fi; \
	MAKE="$(MAKE)" sh scripts/test-on-private-bus.sh

#: The tests of make check on a private bus with no BlueZ, whatever the system bus has (what make
#: check runs when dbus-daemon is installed). Needs dbus-daemon.
check-tests-private: ## make test on a private bus with no BlueZ
	@MAKE="$(MAKE)" sh scripts/test-on-private-bus.sh

##@ Check
#: The volume's glide, the firmware-update and passphrase refusals (profile loader and the layers
#: below), the capture's argv and scrub, the remote views.
safety-tests: ## Fail if a safety test has gone missing
	@missing=''; \
	n=0; \
	while IFS='|' read -r path fn || [ -n "$$path" ]; do \
	  n=$$((n + 1)); \
	  case "$$path" in '#'*) continue ;; esac; \
	  if [ -z "$$path" ] && [ -z "$$fn" ]; then continue; fi; \
	  if [ -z "$$path" ] || [ -z "$$fn" ]; then \
	    echo "scripts/safety-tests.list:$$n: expected 'path|function', got '$$path|$$fn'" >&2; \
	    exit 1; \
	  fi; \
	  grep -q "fn $$fn(" "$$path" 2>/dev/null \
	    || missing="$$missing\n  $$path: $$fn"; \
	done < scripts/safety-tests.list; \
	if [ -n "$$missing" ]; then \
	  printf 'missing safety test:%b\n' "$$missing" >&2; \
	  exit 1; \
	fi

#: Also fails on an over-long design doc.
docs-check: ## Fail on a broken doc link, stale path or process tag
	@python3 scripts/docs-check.py --self-test
	@python3 scripts/docs-check.py

#: The table of docs/usage/web-ui.md against the routes the daemon serves.
routes-doc-check: ## Fail if the web routes and their docs table disagree
	@python3 -I scripts/routes-doc-check.py --self-test
	@python3 -I scripts/routes-doc-check.py

docs-check-merge: ## Before a merge to main: docs-check, shipped docs only
	@python3 scripts/docs-check.py --merge

##@ Start
fmt: deps-lint ## Format the code
	$(CARGO) fmt --all

##@ Check
fmt-check: deps-lint ## Fail if code is not formatted
	$(CARGO) fmt --all -- --check
	$(CARGO) fmt --manifest-path crates/svolder-tube-ladspa/Cargo.toml -- --check # the plugin shim is outside the workspace

clippy: deps-lint ## Lint with warnings as errors
	$(CARGO) clippy --workspace --all-targets --all-features -- -D warnings
	$(CARGO) clippy --manifest-path crates/svolder-tube-ladspa/Cargo.toml --target-dir target/ladspa-lint -- -D warnings # the plugin shim is outside the workspace

##@ Clean
clean: ## Remove build output
	$(CARGO) clean

# Docker's images and the container's .env, config/ and run/ stay: they belong to an installed
# container, not to a build.
#: The next build starts as a new checkout's would.
clean-all: clean ## clean, plus the nix link and this checkout's crates
	@if [ -L result ]; then rm result; fi
	@sh scripts/clean-downloads.sh

#: Every Rust project on this machine downloads its crates again.
clean-rust: clean-all ## clean-all, plus cargo's whole download cache
	@sh scripts/clean-downloads.sh all

# PROFILE=<fake profile> and SIGNAL=1 reach the fake device as SVOLDER_FAKE_PROFILE and
# SVOLDER_FAKE_SIGNAL.
# A knob not given is cleared from the shell's environment, so the default is the default.
# AUTOEQ_URL=<base> is where the demo's EQ library reads AutoEq's results from (default: AutoEq's own
# repository): the fake transport otherwise points it at a dead address, and tests and checks keep
# that. The only network the demo uses; it fetches when you search the library.
# An exported SVOLDER_AUTOEQ_URL wins over the default, so a run that sets it (the checks' dead
# address) keeps it; AUTOEQ_URL= (empty) leaves AutoEq off in the demo, and says so.
AUTOEQ_URL ?= $(or $(SVOLDER_AUTOEQ_URL),https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/)
# env takes its options (-u) before the first NAME=value, so every unset comes first.
DEMO_KNOBS = env $(if $(PROFILE),,-u SVOLDER_FAKE_PROFILE) $(if $(SIGNAL),,-u SVOLDER_FAKE_SIGNAL) SVOLDER_AUTOEQ_URL='$(AUTOEQ_URL)' $(if $(PROFILE),SVOLDER_FAKE_PROFILE=$(PROFILE)) $(if $(SIGNAL),SVOLDER_FAKE_SIGNAL=$(SIGNAL))

# The demos run an optimised build (Cargo.toml's `demo` profile, in target/demo): an unoptimised
# one costs about five times the CPU, most of it the TUI's drawing and the spectrum's FFT.
DEMO_BUILD = $(CARGO) build --profile demo -p svolder -p svolderd
DEMO_BIN = target/demo/svolder

##@ Try it
#: Drives your computer's real volume, media player and EQ: a volume or player change stays after
#: the demo; the computer EQ it applied is removed when it ends.
#: PROFILE=fake-amp|fake-mono|fake-five|bifrost3|<profile>   the fake device, any name in profiles/ (default gungnir2-v2, a DAC with tone control; fake-amp, -mono, -five: 2, 1, 5 meters)
#: AUTOEQ_URL=<base>   where the EQ library reads AutoEq from (default the exported SVOLDER_AUTOEQ_URL, else AutoEq's own repository)
#: SIGNAL=1   a demo signal moves the meters (a profile with meters: fake-amp, fake-mono, fake-five)
demo: deps-build ## TUI + web UI on a fake device; drives your real audio
	$(DEMO_BUILD)
	$(DEMO_KNOBS) $(DEMO_BIN) tui --demo --host --web

demo-dac: deps-build ## make demo on the fake DAC; drives your real audio
	@$(MAKE) --no-print-directory demo PROFILE= SIGNAL=

demo-amp: deps-build ## make demo on the fake amp; drives your real audio
	@$(MAKE) --no-print-directory demo PROFILE=fake-amp SIGNAL=1

#: The computer side (volume, EQ points, presets) is simulated in the demo's daemon, which the TUI
#: and the web page share.
demo-computer: deps-build ## TUI + web UI on a fake DAC; your audio untouched
	$(DEMO_BUILD)
	$(DEMO_KNOBS) $(DEMO_BIN) tui --demo --web

demo-computer-amp: deps-build ## demo-computer on the fake amp; your audio untouched
	@$(MAKE) --no-print-directory demo-computer PROFILE=fake-amp SIGNAL=1

#: Touches nothing of yours.
demo-safe: deps-build ## TUI alone on a fake device; your audio untouched
	$(DEMO_BUILD)
	$(DEMO_KNOBS) $(DEMO_BIN) tui --demo

#: Starts svolder-sim for the official Schiit phone app (legacy advertisement, decoded frames
#: printed), after checking bluetoothd's flags read-only; when they are missing it prints the
#: systemd drop-in and the commands, changes nothing and starts nothing. Uses a real adapter,
#: so pick one no device of yours uses. Passphrase 1234. The app lists it as svolder-sim.
#: A=<hciN>   the Bluetooth adapter the sim advertises on (default hci0)
#: MODEL=<profile>   the built-in device profile it emulates (default gungnir2-v2)
sim-app: deps-build ## Simulator for the Schiit phone app; uses a real adapter
	$(CARGO) build -p svolder-sim
	@SIM_APP_BIN="$${CARGO_TARGET_DIR:-target}/debug/svolder-sim" sh scripts/sim-app.sh --adapter $(or $(A),hci0) --model $(or $(MODEL),gungnir2-v2)

sim-app-test:
	@sh scripts/sim-app-test.sh

##@ Pictures and generated docs
#: Needs ffmpeg, fonts-ubuntu and fonts-dejavu-core; downloads one AutoEq file once.
#: The two Visualizer pictures come from make screenshots-kitty.
screenshots: deps-build ## Draw the README's TUI pictures into docs/images
	@bash scripts/screenshots.sh

#: The README's two Visualizer pictures as a kitty-graphics terminal draws them: a nested Xephyr
#: display, a throwaway Ghostty (X11, 120x40 cells) on the release TUI joined to a fake daemon in
#: scoped homes; writes docs/images/visualizer-{studio,meters}.webp. Needs xserver-xephyr,
#: imagemagick, ffmpeg and ghostty; shows an Xephyr window for about a minute.
screenshots-kitty: ## README Visualizer pictures in kitty-picture mode
	@bash scripts/screenshots-kitty.sh

#: Writes target/screenshots/mascot/<entrance>-{in,landed,out}.png, one trio for each of the seven
#: entrances; needs ffmpeg, fonts-ubuntu and fonts-dejavu-core, no network.
mascot-shots: ## Draw a still of each of the squirrel's entrances and exits
	$(CARGO) test -q -p svolder --bin svolder -- --ignored tui::screenshots::mascot::mascot_entrances
	@for f in target/screenshots/mascot/*.ppm; do ffmpeg -loglevel error -y -i "$$f" "$${f%.ppm}.png" || exit 1; done

#: Writes target/screenshots/vu/{100x45,160x50,100x45-cover}.{ppm,txt}: the device screen with the
#: TUI's VU rows; no network, fonts as for the other stills.
vu-shots: ## Draw the TUI's VU rows at 100x45 and 160x50
	$(CARGO) test -q -p svolder --bin svolder -- --ignored tui::screenshots::vu_shots

web-icons: ## Draw the web UI's icons from the wordmark (ffmpeg)
	$(CARGO) test -q -p svolderd --bin svolderd -- --ignored --exact web::icons::draw
	for size in 192 512; do \
	  ffmpeg -v error -y -fflags +bitexact -i target/web-icons/icon-$$size.ppm -map_metadata -1 \
	    -flags:v +bitexact -pred mixed bins/svolderd/web/icon-$$size.png; \
	done

##@ Check
rate-check-test: ## Run rate-check's parsers on saved output (no PipeWire)
	@bash scripts/rate-check.sh --self-test >/dev/null || bash scripts/rate-check.sh --self-test
VU_GOLDEN := scripts/web-checks/fixtures/vu-ballistics.json
#: The VU needle's golden path: the web page's needle is checked against this file.
vu-golden: ## Rewrite the VU needle's golden file from the Rust engine
	@$(CARGO) run -q -p svolder-host --example vu_golden > $(VU_GOLDEN).tmp && mv $(VU_GOLDEN).tmp $(VU_GOLDEN)
vu-golden-check: ## Fail if the VU golden file is not what the engine gives
	@$(CARGO) run -q -p svolder-host --example vu_golden | cmp -s - $(VU_GOLDEN) || { echo "vu-golden-check: $(VU_GOLDEN) is out of date: make vu-golden"; exit 1; }
	@echo "vu-golden-check: the golden file matches the engine"
#: Runs the release-notes extraction on a temp repo, then the build image key's self-test.
release-notes-test: ## Self-test release notes, image key, source tarball
	@bash packaging/release-notes.sh --self-test >/dev/null || bash packaging/release-notes.sh --self-test
	@bash packaging/build-image.sh --self-test >/dev/null || bash packaging/build-image.sh --self-test
	@bash packaging/source-test.sh >/dev/null || bash packaging/source-test.sh

##@ Pictures and generated docs
.PHONY: vendor-three
#: Fetches three.js r187 from the npm registry, checks the pinned sha256 and writes its three build
#: files, unmodified, into the theme Void Garden's vendor folder (a second run writes nothing).
vendor-three: ## Fetch the vendored three.js files for Void Garden
	@sh scripts/vendor-three.sh

##@ Long checks (not part of check)
#: Measures on the real PipeWire session with silent streams.
rate-check: ## By hand: does the capture leave the rate to the player?
	@bash scripts/rate-check.sh

##@ Pictures and generated docs
#: Into target/web-shots. Needs both browsers, ffmpeg and python3-websockets; run
#: make screenshots once first.
web-shots: ## Web UI stills in Firefox and Chromium, README pictures
	@bash scripts/web-shots.sh

#: The README's two Home Assistant pictures, docs/images/ha-dashboard.webp and ha-phone.webp, from
#: the custom:svolder page of YOUR Home Assistant: a private fake svolderd (a Bifrost 3 named
#: "Bifrost 3", a computer named "Desk") publishes to its broker, headless Chromium draws this
#: checkout's cards on that page and shoots its content area. Home Assistant is only read; the
#: rig's retained topics are cleared and checked gone, and a run that was killed is cleaned up by the
#: next one. Needs chromium, mosquitto-clients, bwrap, ffmpeg and python3-websockets. Three variables
#: have no default and must be in the environment: HA_URL (your Home Assistant, e.g.
#: http://homeassistant.local:8123), HA_TOKEN_FILE (a file with a long-lived access token) and
#: HA_MQTT_PASSWORD_FILE (a file with the broker login's password).
#: HA_MQTT_HOST=<host>   the broker's host (default: HA_URL's host)
#: HA_MQTT_USER=<name>   the broker login (default svolder)
#: HA_SHOTS_DASHBOARD=<path>   url path of a dashboard on the custom:svolder strategy (default svolder-auto)
ha-shots: ## Home Assistant pictures from your HA's svolder page
	@bash scripts/ha-shots.sh

#: The README's two GNOME indicator pictures, docs/images/gnome-indicator-untouched.webp and
#: gnome-indicator-changed.webp: the headless GNOME Shell of gnome-extension-check at scale 3 (a fake
#: svolder, the blessed fixtures, scratch homes; never your session) shoots the "untouched end to
#: end" and the "DAC changes the sound" states, each as the top-bar item above its open popup,
#: composed with python3-pil into lossless WebP. Needs gnome-shell, dbus-run-session and
#: python3-pil.
gnome-shots: ## GNOME indicator pictures from a headless GNOME Shell
	@sh scripts/gnome-shots.sh

#: Chromium: DAC and amp, desktop and phone, light and dark.
paper-shots: deps-build ## Paper's stills into target/web-shots/paper
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/paper_shots.py

#: Chromium: DAC, amp chosen, declared hop chosen, lost link, + sheet, linked amp shown, tablet, phone.
signal-shots: deps-build ## Signal's stills into target/web-shots/signal
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/signal_shots.py

#: Chromium: desktop at rest, a bubble held, the sheet, out of reach, no capture, phone upright
#: and sideways (DAC and computer side).
nightdrive-shots: deps-build ## Night drive's stills into target/web-shots/nightdrive
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/nightdrive_shots.py

.PHONY: voidgarden-shots
#: Chromium (the stock WebGL2 tier, Full motion): desktop at rest, the panel spread, out of reach, no
#: capture, and a phone upright and sideways (the device's side and the computer's).
voidgarden-shots: deps-build ## Void Garden's stills into target/web-shots/voidgarden
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/voidgarden_shots.py

.PHONY: voidgarden-readme-shots
#: The README candidates, 1600 by 900, HUD off: `make voidgarden-readme-shots ARGS='ground-dawn space-orbit'` (no ARGS: all).
voidgarden-readme-shots: deps-build ## Void Garden's README candidates (stills)
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/voidgarden_readme.py target/web-shots/voidgarden-readme $(ARGS)

.PHONY: voidgarden-readme-pics
#: The README's two Void Garden pictures alone (make web-shots makes them last): `make voidgarden-readme-pics
#: VOIDGARDEN_README_SHOTS='ground-three space-rings'`.
voidgarden-readme-pics: ## The README's Void Garden pictures
	@bash scripts/voidgarden-readme-pics.sh

.PHONY: voidgarden-measure
#: Chromium with the machine's GPU (not SwiftShader), the fake host's music: the cost of a frame at each
#: step of the budget's ladder, and what the budget settles on. `make voidgarden-measure ARGS='1920x1080 full
#: step:0,4 settle:60'` (the cases are listed in scripts/web-checks/voidgarden_measure.py); prints JSON lines.
voidgarden-measure: deps-build ## Void Garden's frame cost and budget on the real GPU
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/voidgarden_measure.py $(ARGS)

.PHONY: vg-probe vg-jump-probe vg-phone-probe vg-review vg-edges vg-edges-selftest
#: Draws a second per tier for each word, in one SwiftShader Chromium (both tiers), the median of READS loads.
#: A measuring tool: it asserts nothing. Compare a branch's words with the wave's base file by the 25 % rule.
#: WORDS=<words>   vg-debug words, space separated, `rest` is none (default: rest).
#: READS=<n>   loads per word (default: 3).
#: OUT=<file.json>   where the numbers go (default: not written; the lines are printed).
#: WEB=<dir>   another tree's web dir (default: this one's); SVOLDERD is that tree's daemon.
#: GPU=host   the real GPU instead of SwiftShader, adds gpuMs; refuses unless VG_PROBE_HOST=1 (the controller's, alone, at gates).
#: SETTLE=1   each tier alone, each word let settle (the composite it ends on, capped at 40 s, said when hit), then frames counted for 8 s.
vg-probe: deps-build ## Frame rate per vg-debug word on SwiftShader (WORDS, OUT)
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/vg_probe.py --words $(or $(WORDS),rest) --reads $(or $(READS),3) $(if $(OUT),--out $(OUT)) $(if $(WEB),--web $(WEB)) $(if $(SETTLE),--settle) $(if $(GPU),--gpu $(GPU))

#: The review page: each card's before (BASE) and after (this tree) still, a drag slider and clips, in OUT/index.html.
#: CARDS=<a.json b.json>   card files (`[{id, wave, title, note, words, seed, t, clip_s?}]`), merged by id.
#: OUT=<dir>   where the page and its pictures go.  BASE=<git ref>   the before tree (default: main).
vg-review: deps-build ## Before/after review page (CARDS, OUT, BASE, TIERS)
	@test -n "$(CARDS)" -a -n "$(OUT)" || { echo "usage: make vg-review CARDS='a.json b.json' OUT=<dir> [BASE=<git ref>] [TIERS=webgpu,webgl2]"; exit 2; }
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/vg_review.py --base-ref $(or $(BASE),main) --cards $(CARDS) --out $(OUT) --tiers $(or $(TIERS),webgl2)

#: The edge-harshness number of thin features (rain, neon rain, dust, grid lines, code glyphs, lasers): the share of edge pixel
#: pairs that are single-pixel jumps, on a fixed still per feature, before (BASE) and after (this tree), per tier.
#: BASE=<git ref>   the before tree (default: main).  TIERS=<webgl2,webgpu>  FEATURES=<a,b>  OUT=<file.json>  PNGS=<dir>
vg-edges: deps-build ## Edge harshness of thin features, before vs after
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/vg_edges.py --base-ref $(or $(BASE),main) $(if $(TIERS),--tiers $(TIERS)) $(if $(FEATURES),--features $(FEATURES)) $(if $(OUT),--out $(OUT)) $(if $(PNGS),--png-dir $(PNGS))

#: The light measure of vg-edges on synthetic lines (1 px against 2.5 px at the same light read the same).
vg-edges-selftest: ## vg_edges light-measure self-test
	@python3 scripts/web-checks/vg_edges.py --self-test

#: The longest frame around each journey's jump, per tier on SwiftShader (640x360). A measuring tool.
#: JOURNEYS=<kinds>   journey kinds, space separated (default: approach dissolve glyph-rise dive climb flip).
#: OUT=<file.json>   where the numbers go (default: not written).
vg-jump-probe: deps-build ## Longest frame around each journey jump (JOURNEYS, OUT)
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/vg_jump_probe.py $(if $(JOURNEYS),--journeys $(JOURNEYS)) $(if $(OUT),--out $(OUT)) $(if $(WEB),--web $(WEB))

#: The first compile and first draw on the phone tier (390x844, DPR 3, touch) on SwiftShader. A measuring tool.
#: READS=<n>   fresh loads (default: 3).
#: OUT=<file.json>   where the numbers go (default: not written).
#: WORDS=<w,w>   vg-debug words forced on every load, comma-joined (default: none).
vg-phone-probe: deps-build ## Phone-tier first compile and draw, SwiftShader (READS, OUT)
	@$(CARGO) build -q -p svolderd
	@python3 scripts/web-checks/vg_phone_probe.py --reads $(or $(READS),3) $(if $(OUT),--out $(OUT)) $(if $(WEB),--web $(WEB)) $(if $(WORDS),--words $(WORDS))

.PHONY: voidgarden-vj-record
#: Prints the recorded still statistics of scripts/web-checks/voidgarden_vj.py (its `BASE`) for both engines
#: and both tiers, from the web directory `WEB` (a worktree's bins/svolderd/web at the look to record): re-record
#: when the stills' look changes (a new world, a palette, a layer) and paste the lines into `BASE`.
#: `make voidgarden-vj-record WEB=/path/to/worktree/bins/svolderd/web`.
voidgarden-vj-record: deps-build ## Void Garden's VJ check: print the still statistics to record
	@$(CARGO) build -q -p svolderd
	@SMOKE_WEB=$(WEB) python3 scripts/web-checks/voidgarden_vj.py chromium --record
	@SMOKE_WEB=$(WEB) python3 scripts/web-checks/voidgarden_vj.py firefox --record

##@ Check
#: Needs python3, bash, git and flock; no browser.
web-snippets: ## Fail on moved snippets, unlisted or red self-tests
	@python3 scripts/web-checks/snippets.py
	@python3 -I scripts/web-checks/node-list.py --self-test
	@python3 -I scripts/web-checks/node-list.py
	@python3 -I scripts/web-checks/touched.py --self-test
	@python3 -I scripts/web-checks/common.py --self-test
	@python3 scripts/web-checks/voidgarden_base.py --self-test
	@python3 -I scripts/web-affected.py --self-test
	@bash scripts/gate-fails.sh --self-test
	@for t in gate_refusal gate_cache gate_wait; do \
		out=$$(bash scripts/web-checks/$$t.sh 2>&1) || { echo "$$out" >&2; exit 1; }; \
		echo "$$t: ok"; \
	done

##@ Long checks (not part of check)
#: The node harnesses and the browser checks, headless; a failure is re-run alone. Never takes a
#: picture of the smoke. Needs node, node-jsdom, python3-websockets, python3-numpy, python3-pil, both browsers
#: and geckodriver. Cold it takes over an hour; minutes when little changed.
#: WEB_CHECKS_JOBS=<number>   how many checks run side by side (default: from the cores and the CPU pressure)
web-checks: deps-build ## Every web check in Chromium and Firefox
	@bash scripts/web-checks/run-all.sh

#: The full gate with nothing reused from the result cache: required before a version is tagged for a
#: release build. The serial lane (the timing parts of the split smoke checks, nightdrive_timing) and the
#: node harnesses run cold in every full gate.
#: WEB_CHECKS_JOBS=<number>   how many checks run side by side (default: from the cores and the CPU pressure)
web-checks-cold: deps-build ## The full web gate, cold (before a tag)
	@bash scripts/web-checks/run-all.sh --cold

#: The node harnesses, the browser checks that leave the smoke alone and one short smoke check per
#: browser. Refuses after a smoke file changed: run web-checks then.
#: WEB_CHECKS_JOBS=<number>   how many checks run side by side (default: from the cores and the CPU pressure)
web-checks-quick: deps-build ## The quick web gate (about 38 minutes)
	@bash scripts/web-checks/run-all.sh --quick

#: The quick gate with the logic-only checks (Space key, device presets, core rows) in Chromium
#: only. For a task or a lane end; refuses like the quick gate.
#: WEB_CHECKS_JOBS=<number>   how many checks run side by side (default: from the cores and the CPU pressure)
web-checks-task: deps-build ## The task web gate (quick, logic checks in Chromium only)
	@bash scripts/web-checks/run-all.sh --task

#: The web checks a change touches: what changed since BASE (default main; with TO=R
#: the diff BASE..R alone), matched to the files each check loaded on its last run
#: (target/web-checks/deps) and to the files each node harness imports. Prints the labels and the
#: WEB_CHECKS_ONLY command that runs them. Needs python3 and git only.
#: BASE=<rev>   the revision to compare against
#: TO=<rev>     with BASE, the diff BASE..TO alone (the working tree is left out)
web-touched: ## Which web checks a change touches
	@python3 -I scripts/web-checks/touched.py $(if $(TO),$(or $(BASE),main) $(TO),$(BASE))

#: Every web check that names what a change adds or removes (an element id, a popup, a menu row,
#: a note's words, an SSE event) or loads what it changes (web-touched's list), run in one go, both
#: engines at once, under the gate's own lock. A web lane runs it at CODE DONE. The timing parts are
#: listed, not run (they are owed to the gate on a quiet machine). Needs python3 and git; a run needs
#: the browsers and geckodriver, as web-checks (which builds svolderd itself).
#: BASE=<rev>   the revision to compare against (default $$WEB_CHECKS_BASE, else the newest
#:              release-X.Y.Z branch behind HEAD, else main; with TO and no BASE: main, as web-touched)
#: TO=<rev>     with BASE, the diff BASE..TO alone (the working tree is left out)
#: LIST=1       print the labels and why, run nothing
#: TIMING=1     run the timing parts too (a quiet machine only)
web-checks-affected: deps-build ## The web checks that name what a change touched, both engines
	@python3 -I scripts/web-affected.py $(if $(LIST),--list) $(if $(TIMING),--timing) $(if $(TO),$(or $(BASE),main) $(TO),$(BASE))

#: The checks still red at the end of a web gate log, each with its FAIL lines; exit 1 when any is,
#: 2 when the log has no closing line (the gate did not finish).
#: LOG=<file>   the gate's log (the output of make web-checks)
gate-fails: ## Every check still red in a web gate log
	@test -n "$(LOG)" || { echo "gate-fails: set LOG=<file>" >&2; exit 1; }
	@bash scripts/gate-fails.sh "$(LOG)"

#: Needs two extended-advertising controllers.
e2e: deps-build ## End to end over BlueZ
	@bash scripts/e2e.sh

#: The slow checks of scripts/gate/checks.conf (test, preamp-lab, tube-release, tui-harness, host-e2e,
#: gnome-extension, which needs gjs, and web-checks), each skipped when a stamp says it passed on the same git tree hashes of the paths it depends on, the
#: same rustc and the same parameters; ends with a table of result and seconds. A dirty tree under a
#: check's paths, a git failure, a tree that changed mid-run, a failure, or a make variable, T, CARGO
#: or SVOLDER_* setting that changes what runs never reuse or stamp. Stamps live in target/gate-stamps.
#: GATE_CHECKS='<names>'   run only these (default: all but preamp-lab-fresh, a new seed each time)
#: GATE_FRESH=1   run every check (a pass is still stamped)
#: GATE_REPORT=<file>   append the table to this file
#: SEED=<number>   the lab's seed (default 1000, the stamped regression run)
#: RUNS=<number>   the lab's sequences (default 5000)
gate: deps-build ## Slow checks, reusing a pass on unchanged inputs
	@GATE_CHECKS='$(GATE_CHECKS)' bash scripts/gate/gate.sh run

#: A private PipeWire and WirePlumber: no sound card, never touches your session.
host-e2e: deps-build ## The computer EQ end to end on a private PipeWire
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolderd
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder-host --example xf_expect
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder-host --example vs_expect
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder-host --example tube_expect
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder-tube-so --examples
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder
	@bash scripts/host-e2e/run.sh

#: Phases B and C of host-e2e alone (bit-exactness through pipe sinks, and `svolder host check` against it):
#: about a minute on a quiet machine, exclusive like host-e2e. Prints `host-e2e-bits: PASS` (exit 0) or the
#: failed checks.
host-e2e-bits: deps-build ## Bit-exact samples and svolder's words, private PipeWire
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder
	@bash scripts/host-e2e/run.sh bits

#: Random event sequences against a model of PipeWire, each block under fresh and reused node ids.
#: SEED=<number>   the first sequence's seed (default 1000)
#: RUNS=<number>   how many sequences (default 5000)
preamp-lab: deps-build ## Long run of the computer EQ's preamp lab
	@. scripts/tmp-base.sh; scratch=$$(svtmp_dir sv) || exit 1; \
	trap 'rm -rf "$$scratch"' EXIT; \
	SVOLDER_LAB_SEED="$(or $(SEED),1000)" SVOLDER_LAB_RUNS="$(or $(RUNS),5000)" TMPDIR="$$scratch" \
	  $(CARGO) test --release -p svolder-host --lib -- --ignored --nocapture the_lab_finds_nothing_in_a_long_run

#: Writes every lab seed's outcome (each profile, both models of ids) to OUT, one line each;
#: SEED, RUNS (400) and THREADS (4) choose the block; TRACE=1 adds each run's trace. Two runs,
#: before and after a change that must not change what the lab finds, give the same file.
preamp-lab-outcomes: deps-build ## Each lab seed's outcome, for a before/after diff
	@test -n "$(OUT)" || { echo "preamp-lab-outcomes: set OUT=<file>" >&2; exit 1; }
	@. scripts/tmp-base.sh; scratch=$$(svtmp_dir sv) || exit 1; \
	trap 'rm -rf "$$scratch"' EXIT; \
	SVOLDER_LAB_OUT="$(abspath $(OUT))" SVOLDER_LAB_SEED="$(or $(SEED),1000)" SVOLDER_LAB_RUNS="$(or $(RUNS),400)" \
	  SVOLDER_LAB_THREADS="$(or $(THREADS),4)" $(if $(TRACE),SVOLDER_LAB_TRACE=1) TMPDIR="$$scratch" \
	  $(CARGO) test --release -p svolder-host --lib -- --ignored --nocapture --exact eq::lab::tests::lab_outcomes

##@ Release builds (docker)
docker: ## Build the container image (skips without Docker)
	@VERSION=$(VERSION) SOURCE_DATE_EPOCH=$(SOURCE_DATE_EPOCH) ALLOW_DIRTY=$(ALLOW_DIRTY) sh scripts/docker.sh

##@ Install
#: PREFIX=<directory>   where the binaries go, in PREFIX/bin (default ~/.local)
#: RESTART=0|1   0 leaves a running daemon alone (default 1: restart it on the new build)
install: deps-build ## Build release, install, restart a running daemon
	$(CARGO) build --release --workspace
	install -Dm755 target/release/svolder  $(BINDIR)/svolder
	install -Dm755 target/release/svolderd $(BINDIR)/svolderd
	install -Dm755 target/release/svolder-sim $(BINDIR)/svolder-sim
ifneq ($(RESTART),0)
	@if [ "$$(id -u)" = 0 ]; then \
	  echo "Each user restarts their own daemon: svolder daemon restart"; \
	else \
	  SVOLDER_SYSTEMCTL=$(SYSTEMCTL) $(BINDIR)/svolder daemon restart --if-running \
	    || echo "make: the daemon was not restarted; run 'svolder daemon restart'"; \
	fi
endif
	@echo "Installed to $(BINDIR). Run 'make install-service' to write and enable the units."

# One thing writes the unit files, and it is the verb: it renders them for the socket this
# session resolves and the binary it was run from, writes them where UNITDIR says, and enables
# them. A machine installed by hand and one installed by make end up with the same two files.
#: Through `svolder daemon install`. As root: writes them for every user, and each user enables them.
install-service: install ## Write and enable the user units
	SVOLDER_UNITDIR=$(UNITDIR) SVOLDER_SYSTEMCTL=$(SYSTEMCTL) $(BINDIR)/svolder daemon install

#: As root: removes the files, and each user disables them.
uninstall: ## Remove the installed binaries and the user units
	SVOLDER_UNITDIR=$(UNITDIR) SVOLDER_SYSTEMCTL=$(SYSTEMCTL) \
	  $(BINDIR)/svolder daemon uninstall || true
	rm -f $(BINDIR)/svolder $(BINDIR)/svolderd $(BINDIR)/svolder-sim

#: Packs contrib/gnome-shell/svolder-indicator@rralex.github.io with gnome-extensions and installs the zip into
#: ~/.local/share/gnome-shell/extensions/. It does not enable it: on Wayland log out and in, then
#: `gnome-extensions enable svolder-indicator@rralex.github.io`.
install-gnome-extension: ## Pack and install the GNOME top-bar indicator
	@sh scripts/gnome-extension.sh install

#: Removes the extension from ~/.local/share/gnome-shell/extensions/.
uninstall-gnome-extension: ## Remove the installed GNOME top-bar indicator
	@sh scripts/gnome-extension.sh uninstall

##@ The tube plugin
.PHONY: tube-plugin-check tube-load tube-release-check
#: Reads each plugin file with readelf: no NEEDED, no TEXTREL, only ladspa_descriptor defined, only the host's
#: malloc, free, abort and memory routines undefined. The host build runs here without Docker; the two
#: static builds (`make static`, `make static ARCH=aarch64`) are read too when they exist.
tube-plugin-check: deps-build ## The tube plugin's ELF: no libc, one symbol
	@$(CARGO) build -q -p svolder-tube-so --example write_plugin
	@mkdir -p target/tube-plugin-check
	@$(CARGO) run -q -p svolder-tube-so --example write_plugin -- target/tube-plugin-check/host.so
	@sh scripts/tube-plugin-check.sh target/tube-plugin-check/host.so \
	  target/static/x86_64-unknown-linux-musl/release/build target/static-aarch64/aarch64-unknown-linux-musl/release/build

#: The stage's own tests in the release profile. Many of them (the no-clip grid, the real-time and
#: timing proofs) return at once in a debug build, where `make test` runs, so this is where they
#: run (`make gate` runs it).
tube-release-check: ## The tube stage's tests, release profile
	@$(CARGO) test --release -p svolder-tube

#: The plugin loaded by a PipeWire filter-chain in a sandboxed transient user unit
#: (svolder-tube-load-<pid>) on a private PipeWire, no sound card, never your session. Opt-in.
tube-load: deps-build ## The tube plugin in a sandboxed unit, private PipeWire
	@CARGO_TARGET_DIR="$(CURDIR)/target" $(CARGO) build -q -p svolder-tube-so --examples
	@bash scripts/host-e2e/tube-load.sh
