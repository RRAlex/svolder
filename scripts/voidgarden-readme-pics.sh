#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
#
# make web-shots' last step, also `make voidgarden-readme-pics`: the README's two Void Garden
# pictures, docs/images/voidgarden-<name>.webp. $1 is the folder the stills go under (default
# target/web-shots). The names are the candidates of scripts/web-checks/voidgarden_readme.py, two
# of them, in VOIDGARDEN_README_SHOTS (default below).
set -euo pipefail

root=$(dirname "$(dirname "$(readlink -f "$0")")")
out=${1:-$root/target/web-shots}
images=$root/docs/images
cargo=${CARGO:-cargo}

command -v chromium >/dev/null || { echo "voidgarden-readme-pics: missing chromium" >&2; exit 1; }
python3 -c 'import websockets' 2>/dev/null \
    || { echo "voidgarden-readme-pics: missing python3-websockets" >&2; exit 1; }
encoders=$(ffmpeg -hide_banner -encoders 2>/dev/null || true)
grep -q ' libwebp ' <<<"$encoders" \
    || { echo "voidgarden-readme-pics: missing ffmpeg with libwebp" >&2; exit 1; }
"$cargo" build -q --manifest-path "$root/Cargo.toml" -p svolderd
mkdir -p "$out" "$images"

# Lossy WebP at the highest quality that keeps each picture under 250000 bytes.
picks=${VOIDGARDEN_README_SHOTS:-ground-three space-rings}
read -r -a pick_names <<<"$picks"
[ ${#pick_names[@]} -eq 2 ] || { echo "voidgarden-readme-pics: VOIDGARDEN_README_SHOTS needs two names" >&2; exit 1; }
vg_out=$out/voidgarden-readme
python3 "$root/scripts/web-checks/voidgarden_readme.py" "$vg_out" "${pick_names[@]}" >/dev/null \
    || { echo "voidgarden-readme-pics: the Void Garden stills failed" >&2; exit 1; }
for name in "${pick_names[@]}"; do
    size=0
    for quality in 90 85 80 75 70 65 60 55 50; do
        ffmpeg -v error -y -fflags +bitexact -i "$vg_out/$name.png" -map_metadata -1 \
            -flags:v +bitexact -c:v libwebp -quality "$quality" -compression_level 6 \
            "$images/voidgarden-$name.webp"
        size=$(stat -c %s "$images/voidgarden-$name.webp")
        [ "$size" -le 250000 ] && break
    done
    if [ "$size" -gt 250000 ]; then
        echo "voidgarden-readme-pics: voidgarden-$name.webp is $size bytes, over its 250000 budget" >&2
        exit 1
    fi
    printf 'voidgarden-readme-pics: voidgarden-%s.webp is %d bytes (quality %d), the budget is 250000\n' \
        "$name" "$size" "$quality"
done
