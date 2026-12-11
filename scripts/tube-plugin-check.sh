#!/bin/sh
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
#
# `make tube-plugin-check`: the tube plugin's shared objects (the files named as arguments, one per
# build) load into any distro's PipeWire, so each must:
#   - name no library (no NEEDED entry) and carry no TEXTREL;
#   - define exactly one dynamic symbol, ladspa_descriptor;
#   - leave undefined only what the host process supplies: malloc, free, abort and the memory
#     routines the compiler may call;
#   - map no segment writable and executable at once, and no executable stack.
set -eu

[ "$#" -gt 0 ] || { echo "tube-plugin-check: no plugin file or build directory named" >&2; exit 2; }
command -v readelf >/dev/null || { echo "tube-plugin-check: needs readelf (binutils)" >&2; exit 2; }

# An argument that is a file is checked as it is (the host's comes from the example write_plugin, the
# exact bytes its build embeds). An argument that is a directory (a static build's) must hold exactly one
# svolder_tube.so under a svolder-tube-so build directory: none is skipped with a line saying so when it
# is not the first argument, two or more fail, because which one is current cannot be told.
files=
first=1
for arg in "$@"; do
  case "$arg" in
    *.so) files="$files $arg"; first=0; continue ;;
  esac
  # a directory that does not exist (that static build was never made) finds nothing; find itself
  # would exit 1 on it and stop the script under `set -e`
  found=
  if [ -d "$arg" ]; then
    found=$(find "$arg" -name svolder_tube.so -path '*svolder-tube-so*' 2>/dev/null)
  fi
  if [ "$(printf '%s' "$found" | grep -c .)" -gt 1 ]; then
    echo "tube-plugin-check: more than one plugin under $arg (remove the stale build directory):" >&2
    printf '%s\n' "$found" >&2
    exit 2
  fi
  if [ -z "$found" ]; then
    [ "$first" = 1 ] && { echo "tube-plugin-check: no plugin built under $arg" >&2; exit 2; }
    echo "tube-plugin-check: skipped $arg (not built)"
    continue
  fi
  files="$files $found"
  first=0
done

fail=0
for so in $files; do
  [ -f "$so" ] || { echo "tube-plugin-check: no such file: $so" >&2; exit 2; }
  bad=
  dyn=$(readelf -dW "$so")
  syms=$(readelf --dyn-syms -W "$so")
  segs=$(readelf -lW "$so")
  machine=$(readelf -hW "$so" | sed -n 's/^ *Machine: *//p')

  needed=$(printf '%s\n' "$dyn" | grep '(NEEDED)' || true)
  [ -z "$needed" ] || bad="$bad needs a library: $needed;"
  printf '%s\n' "$dyn" | grep -q 'TEXTREL' && bad="$bad has TEXTREL;"

  defined=$(printf '%s\n' "$syms" | awk 'NR > 3 && $5 != "LOCAL" && $7 != "UND" && $8 != "" { sub(/@.*/, "", $8); print $8 }' | sort -u)
  undefined=$(printf '%s\n' "$syms" | awk 'NR > 3 && $7 == "UND" && $8 != "" { sub(/@.*/, "", $8); print $8 }' | sort -u)
  [ "$defined" = ladspa_descriptor ] || bad="$bad defines [$(echo $defined)] instead of only ladspa_descriptor;"
  for u in $undefined; do
    case "$u" in
      malloc|free|abort|memcpy|memmove|memset|memcmp|bcmp) ;;
      *) bad="$bad leaves $u undefined;" ;;
    esac
  done

  printf '%s\n' "$segs" | grep -E '^ *LOAD' | grep -q 'RWE' && bad="$bad has a writable and executable segment;"
  stack=$(printf '%s\n' "$segs" | grep 'GNU_STACK' || true)
  [ -n "$stack" ] || bad="$bad has no GNU_STACK header (the stack may be executable);"
  printf '%s\n' "$stack" | grep -q 'RWE' && bad="$bad has an executable stack;"

  size=$(wc -c < "$so")
  if [ -n "$bad" ]; then
    echo "tube-plugin-check: FAIL $so ($machine, $size bytes):$bad" >&2
    fail=1
  else
    echo "tube-plugin-check: ok $so ($machine, $size bytes): no NEEDED, no TEXTREL, defines ladspa_descriptor only; undefined: $(echo $undefined)"
  fi
done
exit $fail
