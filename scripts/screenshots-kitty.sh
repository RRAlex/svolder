#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
#
# make screenshots-kitty: the README's two Visualizer pictures (Studio and Meters) as the TUI
# draws them in a terminal that takes kitty graphics, pictures in the panes, not text. A nested
# Xephyr display (no compositor: a window capture of an XWayland GL window returns stale frames)
# holds a throwaway Ghostty on the X11 backend, 120x40 cells, running the release TUI joined to a
# throwaway daemon on the fake transport with the fake host's synthetic music (the Gungnir 2, as
# make screenshots draws it). Scoped homes everywhere; the user's daemon, config and audio are
# not touched. scripts/screenshots-kitty-relay.py runs in the window, sends the keys, waits until
# the TUI has sent pictures after them and captures the window; this script crops each capture to
# the cells, puts the 24 px ground margin of the other stills round it and encodes lossless WebP
# into docs/images/. The .txt twins stay those of make screenshots (the text render documents
# the frame; the pictures cover the same cells).
#
# Xephyr shows one window on the screen for about a minute while this runs.
set -euo pipefail

root=$(dirname "$(dirname "$(readlink -f "$0")")")
images=$root/docs/images
cargo=${CARGO:-cargo}
# The font size that makes a 120x40 window about the size of the other stills (1920x1360).
font_size=${SCREENSHOTS_KITTY_FONT_SIZE:-20}

missing=()
for tool in Xephyr ghostty import convert identify ffmpeg python3; do
    command -v "$tool" >/dev/null || missing+=("$tool")
done
if [ ${#missing[@]} -gt 0 ]; then
    printf 'screenshots-kitty: missing %s (Xephyr: xserver-xephyr, import and convert: imagemagick, ghostty)\n' \
        "${missing[@]}" >&2
    exit 1
fi

"$cargo" build -q --release --manifest-path "$root/Cargo.toml" -p svolder -p svolderd
svolder=$root/target/release/svolder
svolderd=$root/target/release/svolderd

. "$(dirname "$(readlink -f "$0")")/tmp-base.sh"
scratch=$(svtmp_dir shotk) || exit 1
pids=()
cleanup() {
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    wait 2>/dev/null || true
    rm -rf "$scratch"
}
trap cleanup EXIT

# homes DIR: the environment of a built binary here: the homes under DIR, nothing of the user's.
homes() {
    echo XDG_CONFIG_HOME="$1/config" XDG_STATE_HOME="$1/state" XDG_DATA_HOME="$1/data" \
        XDG_CACHE_HOME="$1/cache" XDG_RUNTIME_DIR="$1/run"
}
for h in daemon tui ghostty; do
    mkdir -p -m 700 "$scratch/$h/config/svolder" "$scratch/$h/state" "$scratch/$h/data" \
        "$scratch/$h/cache" "$scratch/$h/run"
done

cat >"$scratch/daemon/config/svolder/config.toml" <<'EOT'
schema = 1

[[device]]
name = "Gungnir 2"
udid = "0102030405060708"
passphrase = "1234"
EOT
# The TUI's own [tui]: pictures on, Studio first, the subtle glow, and 0 VU at -16 dBFS: the fake
# host's music is loud, so at -18 the needles swing into the red zone; at -16 they sit a little under 0 VU.
cat >"$scratch/tui/config/svolder/config.toml" <<'EOT'
schema = 1

[tui]
visualizer_pictures = "auto"
visualizer_mode = "studio"
meter_glow = "subtle"
vu_reference = -16
EOT

sock=$scratch/daemon/run/svolder.sock
# shellcheck disable=SC2046
env -i PATH="$PATH" HOME="$HOME" $(homes "$scratch/daemon") SVOLDER_TRANSPORT=fake \
    SVOLDER_ADAPTER=hci-none SVOLDER_SYSTEMCTL="$scratch/no-systemctl" \
    SVOLDER_FAKE_PROFILE=gungnir2-v2 SVOLDER_HOST=fake \
    "$svolderd" --socket "$sock" --config "$scratch/daemon/config/svolder/config.toml" \
    >"$scratch/daemon.log" 2>&1 &
pids+=($!)

# The nested display: its number comes back on a fifo once the server is up.
mkfifo "$scratch/display"
Xephyr -displayfd 4 -screen 2400x1600 -dpi 96 -noreset -nolisten tcp 4>"$scratch/display" \
    >"$scratch/xephyr.log" 2>&1 &
pids+=($!)
read -r -t 30 number <"$scratch/display" || { echo "screenshots-kitty: Xephyr did not start" >&2; exit 1; }
display=:$number

# The daemon's socket exists when the daemon listens; the TUI's join is refused before that, so
# the relay's command waits for it with a bounded shell test (the TUI retries on `r`).
for _ in $(seq 100); do
    [ -S "$sock" ] && break
    sleep 0.1
done
[ -S "$sock" ] || { echo "screenshots-kitty: the daemon never listened; see $scratch/daemon.log" >&2; exit 1; }

out=$scratch/out
mkdir -p "$out"
right='\x1b[C'
# shellcheck disable=SC2046
env -i PATH="$PATH" HOME="$HOME" DISPLAY="$display" GDK_BACKEND=x11 LANG="${LANG:-C.UTF-8}" \
    $(homes "$scratch/ghostty") \
    timeout 150 ghostty --gtk-single-instance=false --config-default-files=false \
    --window-width=120 --window-height=40 --window-decoration=false \
    --window-padding-x=0 --window-padding-y=0 --font-size="$font_size" \
    --confirm-close-surface=false --quit-after-last-window-closed=true \
    --shell-integration=none \
    -e env $(homes "$scratch/tui") SVOLDER_TRANSPORT=fake SVOLDER_ADAPTER=hci-none \
    SVOLDER_SYSTEMCTL="$scratch/no-systemctl" \
    python3 -I "$root/scripts/screenshots-kitty-relay.py" --display "$display" --out "$out" \
    --shot "studio:v" --shot "meters:$right$right$right$right" \
    -- "$svolder" tui --join "$sock" >"$scratch/ghostty.log" 2>&1 \
    || { echo "screenshots-kitty: the terminal run failed:" >&2; cat "$out/relay.log" "$scratch/ghostty.log" >&2 || true; exit 1; }
cat "$out/relay.log"
grep -q '^ok$' "$out/relay.log" || {
    echo "screenshots-kitty: the relay failed:" >&2
    tail -n 20 "$scratch/daemon.log" "$scratch/ghostty.log" "$scratch/xephyr.log" >&2 || true
    exit 1
}

# The window's pixels: its cells are in the relay's log line; the window sits at 0,0 (no window
# manager). Crop, add the ground margin, encode as make screenshots does.
ground='#070605'
for name in studio meters; do
    size=$(sed -n "s/^$name: .*window \([0-9]*x[0-9]*\)\$/\1/p" "$out/relay.log")
    [ -n "$size" ] || { echo "screenshots-kitty: no $name capture" >&2; exit 1; }
    convert "$out/$name.png" -crop "${size}+0+0" +repage -bordercolor "$ground" -border 24 \
        "$out/$name-framed.png"
    ffmpeg -v error -y -fflags +bitexact -i "$out/$name-framed.png" -map_metadata -1 \
        -flags:v +bitexact -fflags +bitexact -c:v libwebp -lossless 1 -compression_level 6 \
        "$images/visualizer-$name.webp"
    printf 'screenshots-kitty: %s: %s, %d bytes\n' "$name" "$(identify -format '%wx%h' "$images/visualizer-$name.webp")" \
        "$(stat -c %s "$images/visualizer-$name.webp")"
done
if [ -n "${SCREENSHOTS_KITTY_KEEP:-}" ]; then
    mkdir -p "$SCREENSHOTS_KITTY_KEEP"
    cp "$out"/*.png "$out/relay.log" "$SCREENSHOTS_KITTY_KEEP/"
fi
