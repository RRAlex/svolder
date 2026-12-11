#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later

# A `systemctl` for host-e2e's tube phase T3 (SVOLDER_SYSTEMCTL=this file): the daemon, run with the systemd
# manager forced, talks to it as it would to the real one, and this maps the unit it knows
# (svolder-host-eq.service) onto ONE transient unit of the user manager, named $T3S_UNIT, that runs the
# chain's command line against the PRIVATE PipeWire only (its runtime directory and remote are passed with -E).
#
# SAFETY. The only unit this ever names is $T3S_UNIT, which must look like svolder-e2e-eq-<digits>.service.
# Every verb that carries a unit refuses (exit 2) any unit but svolder-host-eq.service, which it maps to that
# one. `show -p Version` (no unit) is read-only. Verbs it does not know are refused. `enable`, `disable` and
# `daemon-reload` do nothing: the unit file the daemon writes is in its private config directory, which the
# real manager never reads, so nothing of the user's unit set changes.
#
# Environment (set by tube.py): T3S_UNIT, T3S_RUN (the private runtime directory), T3S_LOG (where the unit's
# output goes), and the daemon's own XDG_CONFIG_HOME, where its unit file is.
set -uo pipefail

UNIT_NAME=svolder-host-eq.service
T=${T3S_UNIT:-}
RUN=${T3S_RUN:-}
case "$T" in svolder-e2e-eq-[0-9]*.service) ;; *) echo "systemctl-shim: T3S_UNIT is not svolder-e2e-eq-<n>.service" >&2; exit 2 ;; esac
case "$RUN" in /tmp/svolder/pw.??????) ;; *) echo "systemctl-shim: T3S_RUN is not a private PipeWire directory" >&2; exit 2 ;; esac
UID_NUM=$(id -u)
usr() { env -u DBUS_SESSION_BUS_ADDRESS "XDG_RUNTIME_DIR=/run/user/$UID_NUM" systemctl --user "$@"; }

[ "${1:-}" = --user ] && shift
verb=${1:-}
[ -n "$verb" ] || { echo "systemctl-shim: no verb" >&2; exit 2; }
shift

# The unit words of the arguments: svolder-host-eq.service becomes T, anything else naming a unit is refused.
mapped=()
for a in "$@"; do
  case "$a" in
    "$UNIT_NAME") mapped+=("$T") ;;
    *.service|*.socket|*.target|*.slice) echo "systemctl-shim: refuses the unit $a" >&2; exit 2 ;;
    *) mapped+=("$a") ;;
  esac
done

case "$verb" in
  show)
    exec env -u DBUS_SESSION_BUS_ADDRESS "XDG_RUNTIME_DIR=/run/user/$UID_NUM" systemctl --user show "${mapped[@]}" ;;
  daemon-reload|enable|disable)
    exit 0 ;;
  stop|reset-failed)
    [ "${mapped[0]:-}" = "$T" ] || { echo "systemctl-shim: $verb needs $UNIT_NAME" >&2; exit 2; }
    exec env -u DBUS_SESSION_BUS_ADDRESS "XDG_RUNTIME_DIR=/run/user/$UID_NUM" systemctl --user "$verb" "$T" ;;
  restart)
    [ "${mapped[0]:-}" = "$T" ] || { echo "systemctl-shim: restart needs $UNIT_NAME" >&2; exit 2; }
    file="${XDG_CONFIG_HOME:?}/systemd/user/$UNIT_NAME"
    exec_line=$(sed -n 's/^ExecStart=//p' "$file" | head -n 1)
    [ -n "$exec_line" ] || { echo "systemctl-shim: no ExecStart in $file" >&2; exit 1; }
    usr stop "$T" >/dev/null 2>&1 || true
    usr reset-failed "$T" >/dev/null 2>&1 || true
    props=()
    while IFS= read -r line; do props+=(-p "$line"); done < <(sed -n -e 's/^\(LockPersonality=.*\)$/\1/p' -e 's/^\(MemoryDenyWriteExecute=.*\)$/\1/p' \
      -e 's/^\(NoNewPrivileges=.*\)$/\1/p' -e 's/^\(RestrictNamespaces=.*\)$/\1/p' -e 's/^\(SystemCallArchitectures=.*\)$/\1/p' \
      -e 's/^\(SystemCallFilter=.*\)$/\1/p' "$file")
    # shellcheck disable=SC2086  # the ExecStart words are the daemon's own, split on blanks (no quoting in a private path)
    exec env -u DBUS_SESSION_BUS_ADDRESS "XDG_RUNTIME_DIR=/run/user/$UID_NUM" systemd-run --user --quiet --unit="$T" \
      -p Type=simple -p Restart=on-failure -p RuntimeMaxSec=300 "${props[@]}" \
      -p "StandardOutput=file:${T3S_LOG:?}" -p "StandardError=file:${T3S_LOG:?}" \
      -E "XDG_RUNTIME_DIR=$RUN" -E "PIPEWIRE_RUNTIME_DIR=$RUN" -E "PIPEWIRE_REMOTE=svolder-e2e-0" -E "SVPW_RUN=$RUN" \
      -E "DBUS_SESSION_BUS_ADDRESS=unix:path=$RUN/no-bus" \
      -- $exec_line ;;
  *)
    echo "systemctl-shim: refuses the verb $verb" >&2; exit 2 ;;
esac
