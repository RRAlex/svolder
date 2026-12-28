#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
# What run.sh and tube-load.sh share to leave the user's own sound session alone. Sourced, never run.
# The script that sources it sets HERE, REPO and LAUNCHER, a `fail` function, and LABEL (the word its
# closing lines start with).

ME=$(id -un) || fail "cannot tell who runs this" 2
[ -n "$ME" ] || fail "cannot tell who runs this" 2
UID_NUM=$(id -u) || fail "cannot tell who runs this" 2
# The listing of the user's audio processes the before/after comparison reads.
# By the program's own name, not its command line: another job's shell can carry a word like
# SVOLDER_WIREPLUMBER= in its arguments.
# Only the user's session services count: their cgroup is under user@UID.service/session.slice/. A fake
# `pipewire` script some other job's test starts (comm `pipewire`) lives in that job's own cgroup.
audio_procs() {
  local pid rest
  ps -o pid=,comm=,args= -u "$ME" | awk '$2 ~ /^(pipewire|pipewire-pulse|wireplumber)$/' | while read -r pid rest; do
    if grep -q "user@${UID_NUM}\.service/session\.slice/" "/proc/$pid/cgroup" 2>/dev/null; then echo "$pid $rest"; fi
  done || true
}

# Before anything starts: what the listing after the run is held to.
list_before() {
  BEFORE=$(audio_procs)
  [ -n "$BEFORE" ] || fail "cannot see your own PipeWire processes (is your session's PipeWire running?): the before and after comparison would prove nothing" 2
  echo "== your PipeWire and WirePlumber processes before:"
  echo "$BEFORE"
}

# The private instance, its environment taken over and proved; nothing has played yet. The run
# directory is made here, after the sourcing script armed its trap and before the launcher starts, so
# an interrupt at any moment ends whatever was started (`launcher stop` on a directory with nothing in
# it just removes it).
start_private() {
  . "$HERE/../tmp-base.sh"
  SVPW_RUN=$(SVOLDER_TMP_BASE=/tmp/svolder svtmp_dir pw) || fail "mktemp failed" 2
  export SVPW_RUN
  STARTED=1
  local env_out
  env_out=$(bash "$LAUNCHER" start) || fail "the private PipeWire did not start" 2
  eval "$env_out"
  # Refuse unless this is the launcher's environment, whatever else is set.
  case "${SVPW_RUN:-}" in /tmp/svolder/pw.??????) ;; *) fail "the launcher's environment is missing" 2 ;; esac
  [ "${XDG_RUNTIME_DIR:-}" = "$SVPW_RUN" ] && [ "${PIPEWIRE_RUNTIME_DIR:-}" = "$SVPW_RUN" ] \
    && [ "${PIPEWIRE_REMOTE:-}" = svolder-e2e-0 ] || fail "the launcher's environment is missing" 2
  echo "== private instance: $SVPW_RUN"
  bash "$LAUNCHER" proof || fail "proof failed: nothing played" 2
}

# Anything still carrying this run's marker (a tone, a recorder, the daemon) whose command line the
# sourcing script's `ours` takes is ours: end it before the launcher ends the server. Fails when the
# launcher does.
stop_private() {
  local d pid
  for d in /proc/[0-9]*; do
    pid=${d#/proc/}
    [ "$pid" != "$$" ] || continue
    if { tr '\0' '\n' <"$d/environ" | grep -qxF "SVPW_RUN=$SVPW_RUN"; } 2>/dev/null; then
      if ours "$(tr '\0' ' ' <"$d/cmdline" 2>/dev/null)"; then kill -TERM "$pid" 2>/dev/null; fi
    fi
  done
  bash "$LAUNCHER" stop
}

# After the run: the session's processes must be the ones listed before. Fails when they are not.
list_after() {
  local after; after=$(audio_procs)
  echo "== your PipeWire and WirePlumber processes after:"
  echo "$after"
  if [ "$BEFORE" = "$after" ]; then
    echo "$LABEL: your session's processes are unchanged"
  else
    echo "$LABEL: FAIL: the process lists differ" >&2
    diff <(echo "$BEFORE") <(echo "$after") >&2
    return 1
  fi
}
