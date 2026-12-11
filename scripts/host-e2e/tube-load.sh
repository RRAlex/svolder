#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later

# `make tube-load`: the tube stage's LADSPA plugin loaded by a real PipeWire filter-chain, in a
# sandboxed unit, on a PRIVATE PipeWire (no sound card). Opt-in: never part of `make check`.
#
# What it shows:
#   - the plugin loads under the unit's sandbox (MemoryDenyWriteExecute, SystemCallFilter=@system-service,
#     the properties svolder's own unit sets) when named by absolute path;
#   - with `on` 0 a sine through a filter-chain holding only the tube node comes out of a pipe sink equal to
#     the input, bit for bit, delayed by the plugin's latency L (L is the plugin's own figure, from the
#     stage in the DSP crate; the shift is measured against a control run through a builtin copy node, so
#     the stream's own start offset cancels);
#   - the latency PipeWire reports for the node.
#
# SOUND SAFETY. Your own PipeWire is never touched: every PipeWire tool and the daemon run in the environment
# private-pipewire.sh prints. The one transient user unit this run starts is named
# svolder-tube-load-<pid>, points only at the private PipeWire's runtime directory, and is stopped by that
# exact name on every exit. Your own PipeWire and WirePlumber processes are listed before and after and must be
# the same. It never runs the installed svolder or any other unit of yours.
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LAUNCHER="$HERE/private-pipewire.sh"
REPO=$(cd "$HERE/../.." && pwd)

fail() { echo "tube-load: FAIL: $*" >&2; exit "${2:-1}"; }

# The plugin to load and the latency it should report: from the build (make tube-load builds both). The
# plugin is the exact bytes the build embeds, written out by the example write_plugin below; TUBE_SO=<file>
# names another file instead.
PLUGIN_SRC=${TUBE_SO:-}
if [ -z "$PLUGIN_SRC" ]; then
  [ -x "$REPO/target/debug/examples/write_plugin" ] || fail "no target/debug/examples/write_plugin (make tube-load builds it; TUBE_SO=<file> names another plugin)" 2
elif [ ! -f "$PLUGIN_SRC" ]; then
  fail "no plugin file $PLUGIN_SRC" 2
fi
RATE=48000
QUANTUM=256
EXPECT_L=${TUBE_LOAD_LATENCY:-}
if [ -z "$EXPECT_L" ]; then
  [ -x "$REPO/target/debug/examples/stage_latency" ] || fail "no target/debug/examples/stage_latency (make tube-load builds it)" 2
  EXPECT_L=$("$REPO/target/debug/examples/stage_latency" "$RATE") || fail "stage_latency failed" 2
fi
case "$EXPECT_L" in ''|*[!0-9]*) fail "the expected latency '$EXPECT_L' is not a whole number" 2 ;; esac

ME=$(id -un) || fail "cannot tell who runs this" 2
UID_NUM=$(id -u) || fail "cannot tell who runs this" 2
audio_procs() {
  local pid rest
  ps -o pid=,comm=,args= -u "$ME" | awk '$2 ~ /^(pipewire|pipewire-pulse|wireplumber)$/' | while read -r pid rest; do
    if grep -q "user@${UID_NUM}\.service/session\.slice/" "/proc/$pid/cgroup" 2>/dev/null; then echo "$pid $rest"; fi
  done || true
}

command -v pipewire >/dev/null && command -v pw-dump >/dev/null && command -v pw-cat >/dev/null \
  && command -v pw-metadata >/dev/null && command -v wireplumber >/dev/null && command -v systemd-run >/dev/null \
  && command -v systemctl >/dev/null && command -v python3 >/dev/null \
  || fail "needs pipewire, wireplumber and their tools (pw-dump, pw-cat, pw-metadata), systemd-run and python3 with numpy" 2
python3 -I -c 'import numpy' 2>/dev/null || fail "python3 needs numpy" 2
PIPEWIRE_BIN=$(command -v pipewire)

BEFORE=$(audio_procs)
[ -n "$BEFORE" ] || fail "cannot see your own PipeWire processes (is your session's PipeWire running?): the before and after comparison would prove nothing" 2
echo "== your PipeWire and WirePlumber processes before:"
echo "$BEFORE"

UNIT="svolder-tube-load-$$"
# The user manager is reached through its own runtime directory, whatever the private environment says; the
# unit's own environment is set explicitly below.
usr() { env -u DBUS_SESSION_BUS_ADDRESS "XDG_RUNTIME_DIR=/run/user/$UID_NUM" "$@"; }
UNIT_UP=
STARTED=
SINK_PID=
stop_unit() {
  if [ -n "$UNIT_UP" ]; then
    usr systemctl --user stop "$UNIT.service" >/dev/null 2>&1 || true
    usr systemctl --user reset-failed "$UNIT.service" >/dev/null 2>&1 || true
    UNIT_UP=
  fi
}
cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  stop_unit
  if [ -n "$SINK_PID" ] && kill -0 "$SINK_PID" 2>/dev/null; then
    kill -TERM "$SINK_PID" 2>/dev/null
    wait "$SINK_PID" 2>/dev/null
  fi
  if [ "$rc" != 0 ] && [ -n "${SVPW_RUN:-}" ] && [ -d "$SVPW_RUN" ]; then
    echo "== the unit's and the private PipeWire's last lines:"
    tail -n 8 "$SVPW_RUN"/unit-*.log "$SVPW_RUN/pipewire.log" 2>/dev/null
  fi
  if [ -n "$STARTED" ]; then
    local d pid
    for d in /proc/[0-9]*; do
      pid=${d#/proc/}
      [ "$pid" != "$$" ] || continue
      if { tr '\0' '\n' <"$d/environ" | grep -qxF "SVPW_RUN=$SVPW_RUN"; } 2>/dev/null; then
        case "$(tr '\0' ' ' <"$d/cmdline" 2>/dev/null)" in
          *pw-cat*|*pw-metadata*|*tube-sink.conf*) kill -TERM "$pid" 2>/dev/null ;;
        esac
      fi
    done
    bash "$LAUNCHER" stop || rc=1
  fi
  local after; after=$(audio_procs)
  echo "== your PipeWire and WirePlumber processes after:"
  echo "$after"
  if [ "$BEFORE" = "$after" ]; then
    echo "tube-load: your session's processes are unchanged"
  else
    echo "tube-load: FAIL: the process lists differ" >&2
    diff <(echo "$BEFORE") <(echo "$after") >&2
    rc=1
  fi
  if usr systemctl --user list-units --all --no-legend "$UNIT.service" 2>/dev/null | grep -q .; then
    echo "tube-load: FAIL: the unit $UNIT is still listed" >&2
    rc=1
  else
    echo "tube-load: the unit $UNIT is gone"
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

. "$HERE/../tmp-base.sh"
SVPW_RUN=$(SVOLDER_TMP_BASE=/tmp/svolder svtmp_dir pw) || fail "mktemp failed" 2
export SVPW_RUN
STARTED=1
env_out=$(bash "$LAUNCHER" start) || fail "the private PipeWire did not start" 2
eval "$env_out"
case "${SVPW_RUN:-}" in /tmp/svolder/pw.??????) ;; *) fail "the launcher's environment is missing" 2 ;; esac
[ "${XDG_RUNTIME_DIR:-}" = "$SVPW_RUN" ] && [ "${PIPEWIRE_RUNTIME_DIR:-}" = "$SVPW_RUN" ] \
  && [ "${PIPEWIRE_REMOTE:-}" = svolder-e2e-0 ] || fail "the launcher's environment is missing" 2
echo "== private instance: $SVPW_RUN"
bash "$LAUNCHER" proof || fail "proof failed: nothing played" 2

RUN=$SVPW_RUN
# The plugin by absolute path under a name that carries its hash, as svolder writes it.
mkdir -p "$RUN/plugins"
if [ -n "$PLUGIN_SRC" ]; then
  cp -- "$PLUGIN_SRC" "$RUN/plugins/plugin.so" || fail "cannot copy the plugin"
else
  "$REPO/target/debug/examples/write_plugin" "$RUN/plugins/plugin.so" || fail "write_plugin failed"
fi
HASH=$(sha256sum "$RUN/plugins/plugin.so" | cut -c1-12)
PLUGIN="$RUN/plugins/svolder-tube-$HASH.so"
mv -- "$RUN/plugins/plugin.so" "$PLUGIN" || fail "cannot name the plugin"
echo "== plugin $PLUGIN ($(stat -c %s "$PLUGIN") bytes), expected latency $EXPECT_L samples at $RATE Hz"

# A fixed graph period, so the stream's start offset is a whole number of periods.
pw-metadata -n settings 0 clock.force-quantum "$QUANTUM" >/dev/null || fail "pw-metadata failed"

# The pipe sink: a client of the private PipeWire (not of the unit), handing what it plays to a FIFO.
cat > "$RUN/tube-sink.conf" <<EOF
context.properties = {
    core.daemon = false
    log.level = 2
    support.dbus = false
}
context.spa-libs = {
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}
context.modules = [
    { name = libpipewire-module-protocol-native }
    { name = libpipewire-module-client-node }
    { name = libpipewire-module-adapter }
    { name = libpipewire-module-pipe-tunnel
      args = { tunnel.mode = sink pipe.filename = "$RUN/tube_pipe.pipe"
               audio.format = F32LE audio.rate = $RATE audio.channels = 2 audio.position = [ FL FR ]
               stream.props = { node.name = tube_pipe node.description = "tube load pipe sink" } } }
]
EOF
( exec setsid pipewire -c "$RUN/tube-sink.conf" >"$RUN/tube-sink.log" 2>&1 </dev/null ) &
SINK_PID=$!

# The chain's conf: the same frame as svolder's host EQ (context, modules, one filter-chain node), a graph of
# only the tube node (mode tube) or of builtin copy nodes (mode control).
write_conf() { # write_conf <mode> <file>
  local graph
  if [ "$1" = tube ]; then
    graph='nodes = [ { type = ladspa name = tube plugin = "'"$PLUGIN"'" label = svolder_tube control = { "on" = 0 } } ]
                inputs  = [ "tube:in_l" "tube:in_r" ]
                outputs = [ "tube:out_l" "tube:out_r" ]'
  else
    graph='nodes = [ { type = builtin name = cl label = copy } { type = builtin name = cr label = copy } ]
                inputs  = [ "cl:In" "cr:In" ]
                outputs = [ "cl:Out" "cr:Out" ]'
  fi
  cat > "$2" <<EOF
context.properties = {
    log.level = 2
    support.dbus = false
}
context.spa-libs = {
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}
context.modules = [
    { name = libpipewire-module-protocol-native }
    { name = libpipewire-module-client-node }
    { name = libpipewire-module-adapter }
    { name = libpipewire-module-filter-chain
        args = {
            node.description = "tube load test"
            media.name       = "tube load test"
            filter.graph = {
                $graph
            }
            audio.channels = 2
            audio.position = [ FL FR ]
            capture.props = {
                node.name = "tube_in"
                node.description = "tube load test"
                media.class = Audio/Sink
            }
            playback.props = {
                node.name = "tube_out"
                node.passive = true
                target.object = "tube_pipe"
                stream.dont-remix = true
            }
        }
    }
]
EOF
}

# start_unit <mode>: the chain as a transient service of the user manager, sandboxed like svolder's unit, its
# environment pointing only at the private PipeWire.
start_unit() {
  local mode=$1 conf="$RUN/chain-$1.conf"
  write_conf "$mode" "$conf"
  usr systemd-run --user --quiet --unit="$UNIT" --collect \
    -p LockPersonality=yes -p MemoryDenyWriteExecute=yes -p NoNewPrivileges=yes -p RestrictNamespaces=yes -p RuntimeMaxSec=300 \
    -p SystemCallArchitectures=native -p SystemCallFilter=@system-service \
    -p "StandardOutput=file:$RUN/unit-$mode.log" -p "StandardError=file:$RUN/unit-$mode.log" \
    -E "XDG_RUNTIME_DIR=$RUN" -E "PIPEWIRE_RUNTIME_DIR=$RUN" -E "PIPEWIRE_REMOTE=svolder-e2e-0" \
    -E "DBUS_SESSION_BUS_ADDRESS=unix:path=$RUN/no-bus" \
    -- "$PIPEWIRE_BIN" -c "$conf" || fail "systemd-run did not start the unit"
  UNIT_UP=1
  local pid; pid=$(usr systemctl --user show "$UNIT.service" -p MainPID --value)
  [ -n "$pid" ] && [ "$pid" != 0 ] || fail "the unit has no main process"
  # The unit's environment points at the private PipeWire and nothing else of PipeWire's.
  local env; env=$(usr systemctl --user show "$UNIT.service" -p Environment --value | tr ' ' '\n')
  grep -qxF "PIPEWIRE_RUNTIME_DIR=$RUN" <<<"$env" && grep -qxF "XDG_RUNTIME_DIR=$RUN" <<<"$env" \
    && grep -qxF "PIPEWIRE_REMOTE=svolder-e2e-0" <<<"$env" || fail "the unit's environment is not the private PipeWire's"
  echo "== [$mode] unit $UNIT.service, pid $pid; sandbox: $(usr systemctl --user show "$UNIT.service" -p MemoryDenyWriteExecute -p SystemCallFilter | tr '\n' ' ' | cut -c1-120)"
  echo "== [$mode] $(grep -E '^Seccomp:' "/proc/$pid/status") (2 = a filter is installed)"
  grep -qx 'Seccomp:[[:space:]]*2' "/proc/$pid/status" || fail "the unit's process has no seccomp filter"
}

read -r -d '' CAPTURE <<'PY'
import json, os, select, subprocess, sys, threading, time, fcntl
import numpy as np

run, mode, rate, quantum = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
SECONDS = 2
N = rate * SECONDS
t = np.arange(N) / rate
left = (10 ** (-12 / 20) * np.sin(2 * np.pi * 997.0 * t + 0.3)).astype('<f4')
right = (10 ** (-12 / 20) * np.sin(2 * np.pi * 1013.0 * t + 0.7)).astype('<f4')
src = np.empty(2 * N, dtype='<f4'); src[0::2] = left; src[1::2] = right
src_path = '%s/in-%s.raw' % (run, mode)
with open(src_path, 'wb') as f:
    f.write(src.tobytes())
    f.write(bytes(8 * 8192))  # silence after: the sine is never the last thing in the stream

def dump():
    return json.loads(subprocess.run(['pw-dump'], capture_output=True, text=True, timeout=15).stdout)

def node_of(d, name):
    for o in d:
        if o['type'].endswith('Node') and (o.get('info') or {}).get('props', {}).get('node.name') == name:
            return o

def linked(d, a, b):
    ia, ib = node_of(d, a), node_of(d, b)
    if not ia or not ib:
        return False
    return any(o['type'].endswith('Link') and o['info'].get('output-node-id') == ia['id']
               and o['info'].get('input-node-id') == ib['id'] for o in d)

def wait(what, fn, deadline=20.0):
    t0 = time.monotonic()
    while time.monotonic() - t0 < deadline:
        v = fn()
        if v:
            return v
        time.sleep(0.1)
    print('tube-load: timed out waiting for ' + what, file=sys.stderr); sys.exit(1)

wait('the chain node and its link to the pipe sink', lambda: linked(dump(), 'tube_out', 'tube_pipe'))

fifo = run + '/tube_pipe.pipe'
fd = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
try:
    fcntl.fcntl(fd, 1031, 1 << 20)
except OSError:
    pass
chunks = []; total = [0]; halt = threading.Event()
def reader():
    while not halt.is_set():
        r, _, _ = select.select([fd], [], [], 0.1)
        if not r:
            continue
        data = os.read(fd, 1 << 16)
        if data:
            chunks.append(data); total[0] += len(data)
        else:
            time.sleep(0.01)
quiet = 0
drain_end = time.monotonic() + 15
while quiet < 3:  # what the sink wrote before the player: silence
    if time.monotonic() > drain_end:
        print('tube-load: the pipe sink never went quiet', file=sys.stderr); sys.exit(1)
    try:
        data = os.read(fd, 1 << 16)
    except BlockingIOError:
        data = b''
    quiet = 0 if data else quiet + 1
    time.sleep(0.05)
th = threading.Thread(target=reader, daemon=True); th.start()

player = subprocess.Popen(['pw-cat', '-p', '--raw', '--rate', str(rate), '--channels', '2', '--format', 'f32',
                           '--target', 'tube_in', '--volume', '1.0', src_path],
                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          start_new_session=True)
try:
    lat = None
    t0 = time.monotonic()
    while player.poll() is None and time.monotonic() - t0 < SECONDS + 20:
        d = dump()
        # The filter-chain's two nodes: the latency it reports is a Latency / ProcessLatency param on each.
        lat = {nm: {k: v for k, v in ((node_of(d, nm) or {}).get('info', {}).get('params') or {}).items() if 'atency' in k}
               for nm in ('tube_in', 'tube_out')}
        time.sleep(0.2)
    if player.poll() is None:
        print('tube-load: pw-cat did not end', file=sys.stderr); sys.exit(1)
    # Wait (a condition) until the capture holds the sine and a margin after it.
    def have_tail():
        raw = b''.join(chunks)
        x = np.frombuffer(raw[: len(raw) // 8 * 8], dtype='<f4').reshape(-1, 2)
        nz = np.flatnonzero(x[:, 0])
        return len(nz) and len(x) >= nz[0] + N + 1024
    wait('the pipe sink to deliver the whole sine', have_tail, 15)
finally:
    halt.set(); th.join(5); os.close(fd)
    if player.poll() is None:
        player.terminate()
raw = b''.join(chunks)
out = np.frombuffer(raw[: len(raw) // 8 * 8], dtype='<f4').reshape(-1, 2)
nz = np.flatnonzero(out[:, 0])
shift = int(nz[0])
seg = out[shift: shift + N]
same = bool(len(seg) == N and np.array_equal(seg[:, 0].view('<u4'), left.view('<u4'))
            and np.array_equal(seg[:, 1].view('<u4'), right.view('<u4')))
bad = None if same else int(np.flatnonzero(seg[:, 0].view('<u4') != left.view('<u4'))[:1].tolist()[0]) if len(seg) == N and (seg[:, 0].view('<u4') != left.view('<u4')).any() else -1
# A capture fault, told exactly: the sines have no exact zero sample (phases 0.3 and 0.7), so a zero inside the
# expected span is a hole (a client that was late); a capture that ends before the span is short.
holes = {}
for ch, want in (('left', left), ('right', right)):
    got = seg[:, 0 if ch == 'left' else 1]
    zeros = np.flatnonzero(got[:len(want)] == 0)
    if len(zeros):
        holes[ch] = {'samples': int(len(zeros)), 'first': int(zeros[0])}
short = int(N - len(seg)) if len(seg) < N else 0
res = {'mode': mode, 'shift': shift, 'shift_mod_quantum': shift % quantum, 'bit_exact': same,
       'first_mismatch': bad, 'reported_latency': lat, 'frames_read': int(len(out)), 'holes': holes, 'short': short}
json.dump(res, open('%s/result-%s.json' % (run, mode), 'w'))
print('== [%s] first sample at %d (%d mod %d), bit-exact %s; PipeWire reports %s' % (mode, shift, shift % quantum, quantum, same, json.dumps(lat)))
PY

read -r -d '' JUDGE <<'PY'
import json, sys
run, expect, quantum = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
# Exit 0: the runs are right. Exit 3: they are not bit-exact and the capture shows a hole or is short (a fault of
# the capture, which the caller may make again). Exit 1: anything else, which fails at once.
c = json.load(open(run + '/result-control.json')); t = json.load(open(run + '/result-tube.json'))
def reported(r):
    """The samples PipeWire reports as each node's process latency (the plugin's `latency` port)."""
    out = {}
    for nm, params in r['reported_latency'].items():
        pl = params.get('ProcessLatency') or []
        out[nm] = pl[0].get('rate', 0) if pl else 0  # no entry reads as 0
    return out
bad, capture_faults = [], []
def fault_of(r):
    words = []
    for ch, h in sorted(r['holes'].items()):
        words.append('%d zero samples on %s from sample %d' % (h['samples'], ch, h['first']))
    if r['short']:
        words.append('%d frames short' % r['short'])
    return ', '.join(words)
for r, what in ((c, 'the control run (builtin copy)'), (t, 'the tube run')):
    if r['bit_exact']:
        continue
    fault = fault_of(r)
    if fault:
        capture_faults.append('%s: %s' % (what, fault))
    else:
        bad.append('%s is not bit-exact (first mismatch at %s) and shows no hole: no retry' % (what, r['first_mismatch']))
d = (t['shift'] - c['shift']) % quantum
if d != expect: bad.append('the tube run is %d samples later than the control modulo %d, the plugin says %d' % (d, quantum, expect))
rc, rt = reported(c), reported(t)
if any(v != 0 for v in rc.values()): bad.append('PipeWire reports a latency for the control: %s' % rc)
if any(v != expect for v in rt.values()): bad.append('PipeWire reports %s samples for the tube nodes, the plugin says %d' % (rt, expect))
print('== the tube path is the input delayed by %d samples more than the control (modulo the %d-sample period); the plugin reports %d' % (d, quantum, expect))
print('== PipeWire reads the latency port: process latency %s samples on the tube nodes (control: %s)' % (rt, rc))
if bad:
    print('tube-load: FAIL: ' + '; '.join(bad + capture_faults), file=sys.stderr); sys.exit(1)
if capture_faults:
    open(run + '/capture-fault.txt', 'w').write('; '.join(capture_faults))
    print('tube-load: a hole in the capture: ' + '; '.join(capture_faults), file=sys.stderr); sys.exit(3)
PY

# A busy machine can leave a hole in a capture (a client that was late), which the bit-for-bit check then reads as a
# break. Only a hole (or a short capture) is made again, up to five times, and each is said; any other difference
# fails at once, and a plugin whose fault comes and goes is not let through by a clean capture after a bad one.
RETRIES=
for attempt in 1 2 3 4 5; do
  for mode in control tube; do
    start_unit "$mode"
    python3 -I -c "$CAPTURE" "$RUN" "$mode" "$RATE" "$QUANTUM" || fail "the $mode run failed"
    stop_unit
  done
  python3 -I -c "$JUDGE" "$RUN" "$EXPECT_L" "$QUANTUM"
  rc=$?
  if [ "$rc" = 0 ]; then
    break
  elif [ "$rc" = 3 ] && [ "$attempt" != 5 ]; then
    RETRIES="$RETRIES attempt $attempt: $(cat "$RUN/capture-fault.txt");"
    echo "tube-load: attempt $attempt had a hole in the capture; the pair of runs is made again"
  else
    fail "the judgement failed (attempt $attempt of 5)"
  fi
done
if [ -n "$RETRIES" ]; then echo "tube-load: PASS (retried:$RETRIES)"; else echo "tube-load: PASS (no retry)"; fi
