#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later

# `make host-e2e`: the computer EQ end to end, on a PRIVATE PipeWire with its own WirePlumber and a
# null sink (no sound card). Opt-in: never part of `make check`, the web checks or CI.
#
# SOUND SAFETY. Your own PipeWire session is never touched:
#   - every PipeWire tool and the daemon run in the environment private-pipewire.sh prints (a
#     run directory of its own as XDG_RUNTIME_DIR, PIPEWIRE_REMOTE, no session bus);
#   - `private-pipewire.sh proof` must pass before anything plays;
#   - this script exits 2 when that environment is missing;
#   - your own PipeWire and WirePlumber processes are listed before and after and must be the same;
#   - a trap ends everything this run started, on any exit.
# It never runs `systemctl --user` (the daemon gets SVOLDER_SYSTEMCTL=/bin/false) and never the
# installed svolder binaries: only target/debug/svolderd.
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LAUNCHER="$HERE/private-pipewire.sh"
ANALYSE="$HERE/analyse.py"
BITS="$HERE/bits.py"
REPO=$(cd "$HERE/../.." && pwd)

fail() { echo "host-e2e: FAIL: $*" >&2; exit "${2:-1}"; }

# `run.sh bits` (make host-e2e-bits) runs phase B alone. No environment variable can make a run of
# only some phases pass for the whole check, so HOST_E2E_ONLY=bits is refused.
BITS_ONLY=0
case "${1:-}" in
  bits) BITS_ONLY=1 ;;
  "") ;;
  *) fail "unknown argument '$1' (only 'bits')" 2 ;;
esac
[ "${HOST_E2E_ONLY:-}" != bits ] || fail "HOST_E2E_ONLY=bits is not a mode: phase B alone is make host-e2e-bits" 2

LABEL=host-e2e
. "$HERE/session-guard.sh"
# What this run may have started, by its command line.
ours() {
  case "$1" in
    *pw-cat*|*pw-record*|*svolderd*|*host-eq.conf*|*bits.conf*|*dbus-daemon*|*pulse.conf*|*paplay*|*pactl*) return 0 ;;
  esac
  return 1
}

command -v pipewire >/dev/null && command -v pw-dump >/dev/null && command -v pw-cat >/dev/null \
  && command -v pw-record >/dev/null && command -v pw-link >/dev/null && command -v pw-metadata >/dev/null \
  && command -v wpctl >/dev/null && command -v wireplumber >/dev/null && command -v python3 >/dev/null \
  && command -v paplay >/dev/null && command -v pactl >/dev/null \
  || fail "needs pipewire, wireplumber and their tools (pw-dump, pw-cat, pw-record, pw-link, pw-metadata, wpctl), paplay and pactl (pulseaudio-utils) and python3 with numpy" 2
python3 -I -c 'import numpy' 2>/dev/null || fail "python3 needs numpy" 2
python3 -I "$HERE/vu_selftest.py" || fail "the VU phase's own check (vu_selftest.py) failed" 2
python3 -I "$HERE/burst_selftest.py" || fail "the tube burst measure's own check (burst_selftest.py) failed" 2
python3 -I "$BITS" --selftest || fail "phase B's own check (bits.py --selftest) failed" 2
# Phase B alone (make host-e2e-bits) needs no daemon (phase C runs target/debug/svolder inside
# bits.py, which the make target builds).
if [ "$BITS_ONLY" = 0 ]; then
  [ -x "$REPO/target/debug/svolderd" ] || fail "no target/debug/svolderd (make host-e2e builds it)" 2
  [ -x "$REPO/target/debug/examples/xf_expect" ] || fail "no target/debug/examples/xf_expect (make host-e2e builds it)" 2
  [ -x "$REPO/target/debug/examples/vs_expect" ] || fail "no target/debug/examples/vs_expect (make host-e2e builds it)" 2
  [ -x "$REPO/target/debug/examples/tube_expect" ] || fail "no target/debug/examples/tube_expect (make host-e2e builds it)" 2
  [ -x "$REPO/target/debug/svolder" ] || fail "no target/debug/svolder (make host-e2e builds it)" 2
  echo "== daemon binary: $REPO/target/debug/svolderd, built $(date -r "$REPO/target/debug/svolderd" '+%F %T')"
fi

# T0, the tube stage's sandboxed load (tube-load.sh), on a private PipeWire of its own, before this run's instance
# exists: the plugin loaded by a real filter-chain in a transient user unit that sees only that instance. It ends
# everything it started and checks your session's processes itself. A full run only (T alone is a dev run of T1-T5).
if [ "$BITS_ONLY" = 0 ] && [ -z "${HOST_E2E_ONLY:-}" ]; then
  echo "== T0: the tube plugin in a sandboxed unit (tube-load.sh)"
  [ -x "$REPO/target/debug/examples/write_plugin" ] && [ -x "$REPO/target/debug/examples/stage_latency" ] \
    || fail "no target/debug/examples/write_plugin or stage_latency (make host-e2e builds them)" 2
  bash "$HERE/tube-load.sh" || fail "T0: the tube plugin's sandboxed load failed"
fi

list_before

STARTED=
PY=
cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [ -n "$PY" ] && kill -0 "$PY" 2>/dev/null; then
    kill -TERM "$PY" 2>/dev/null
    wait "$PY" 2>/dev/null
  fi
  if [ "$rc" != 0 ] && [ -n "${SVPW_RUN:-}" ] && [ -d "$SVPW_RUN" ]; then
    # A failed run keeps its evidence: the run directory is removed below.
    local kept="$REPO/target/host-e2e-failures/$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$kept" && cp -- "$SVPW_RUN"/*.log "$SVPW_RUN"/rec*.wav "$kept"/ 2>/dev/null
    echo "== the private PipeWire's log lines about xruns and late clients:"
    grep -iE 'xrun|too slow|timeout' "$SVPW_RUN/pipewire.log" 2>/dev/null || echo "(none)"
    echo "host-e2e: the logs and recordings of this failed run are in $kept"
  fi
  if [ -n "$STARTED" ]; then
    stop_private || rc=1
  fi
  list_after || rc=1
  [ "$rc" = 0 ] && echo "host-e2e: every process it started is gone"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_private
echo "== while it runs (the private pair is added):"
ps -o pid,args -u "$ME" | grep -E 'pipewire|wireplumber' | grep -v -E 'grep|host-e2e/run.sh'

# The proof that the level checks fail on a chain that does nothing: HOST_E2E_BYPASS=1 make host-e2e
# (never set otherwise). The variable goes in only when it is exactly 1.
BYPASS=0; [ "${HOST_E2E_BYPASS:-}" = 1 ] && BYPASS=1
# HOST_E2E_ONLY=T runs the tube phases T1 to T5 alone, HOST_E2E_ONLY=L the loudness phases alone, HOST_E2E_ONLY=S the scenes phase alone, HOST_E2E_ONLY=P0 the proof of option D alone, HOST_E2E_ONLY=P the climb phases P1 to P5 alone, while they are being
# worked on: it exits 3 and never prints a PASS line. Said here so a variable left in the environment cannot pass for the whole check unnoticed.
[ -z "${HOST_E2E_ONLY:-}" ] || echo "host-e2e: HOST_E2E_ONLY=${HOST_E2E_ONLY} is set: a dev run of some phases, it will not report a pass" >&2
# Runs one phase script under its deadline, as a child the trap can end, and sets rc to its status.
phase() {
  local deadline=$1
  shift
  timeout -k 20 "$deadline" python3 -I "$@" &
  PY=$!
  wait "$PY"
  rc=$?
  PY=
}
# Phases B and C (bits.py) run first: its own PASS is this script's, and analyse.py's `host-e2e: PASS`
# stays the last word of a full run. HOST_E2E_ONLY=L or S (a phase alone) skips it.
if [ "${HOST_E2E_ONLY:-}" = T ]; then
  phase "${HOST_E2E_TUBE_DEADLINE:-900}" "$HERE/tube.py"
  [ "$rc" != 0 ] || { echo "host-e2e: dev run (HOST_E2E_ONLY=T), the tube phases alone: not a pass of host-e2e" >&2; rc=3; }
  exit "$rc"
fi
if [ "${HOST_E2E_ONLY:-}" != L ] && [ "${HOST_E2E_ONLY:-}" != S ] && [ "${HOST_E2E_ONLY:-}" != P0 ] && [ "${HOST_E2E_ONLY:-}" != P ]; then
  phase "${HOST_E2E_BITS_DEADLINE:-300}" "$BITS"
  [ "$rc" = 0 ] || exit "$rc"
  if [ "$BITS_ONLY" = 1 ]; then echo "host-e2e-bits: PASS"; exit 0; fi
  # Phases T1 to T5 (tube.py): the tube stage in the daemon's chain, before analyse.py so its PASS stays the last word.
  phase "${HOST_E2E_TUBE_DEADLINE:-900}" "$HERE/tube.py"
  [ "$rc" = 0 ] || exit "$rc"
fi
HOST_E2E_BYPASS=$BYPASS phase "${HOST_E2E_DEADLINE:-600}" "$ANALYSE"
[ "$rc" = 0 ] || exit "$rc"
exit 0
