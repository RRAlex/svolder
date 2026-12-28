#!/bin/bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Self-test of package.sh's source tarball step and of check-source.sh: the step's own lines, run
# on a throwaway tree with a stand-in cargo, keep the tree's cargo settings beside the vendoring
# ones, and a failed `cargo vendor`, a failed tar or a missing indicator folder ends the script.
# And of the Makefile's `static`: the container that builds the binaries is told the commit's time,
# which svolderd keeps the day of, so that a commit gives the same one on any day.
set -uo pipefail

here=$(dirname "$(readlink -f "$0")")
. "$here/../scripts/tmp-base.sh"
tmp=$(svtmp_dir st) || exit 1
trap 'rm -rf "$tmp"' EXIT

src=$tmp/tree/svolder-9.9.9
mkdir -p "$src/.cargo" "$src/crates/svolder-tube-ladspa" "$tmp/bin"
printf '[env]\nRUST_MIN_STACK = "8388608"\n' >"$src/.cargo/config.toml"
printf '[[package]]\nname = "dep"\nversion = "1.0.0"\nsource = "registry"\n' >"$src/Cargo.lock"
tar -cf "$tmp/archive.tar" -C "$tmp/tree" svolder-9.9.9
cat >"$tmp/bin/cargo" <<'STUB'
#!/bin/sh
[ "${STUB_FAILS:-}" != 1 ] || exit 101
for vendor; do :; done
mkdir -p "$vendor/dep"
printf '[package]\nname = "dep"\nversion = "1.0.0"\n' >"$vendor/dep/Cargo.toml"
printf '[source.crates-io]\nreplace-with = "vendored-sources"\n\n'
printf '[source.vendored-sources]\ndirectory = "%s/%s"\n' "$(pwd)" "$vendor"
STUB
chmod +x "$tmp/bin/cargo"

{
    echo 'set -eu'
    echo "version=9.9.9 name=svolder work=target/package dist=target/dist archive=$tmp/archive.tar"
    echo 'mkdir -p "$work" "$dist"'
    sed -n '/^pack() {/,/^}/p' "$here/package.sh"
    sed -n '/^# The source tarball/,/^pack "\$srcname"/p' "$here/package.sh"
} >"$tmp/step.sh"
step() { # <run folder>
    mkdir -p "$tmp/$1"
    (cd "$tmp/$1" && PATH="$tmp/bin:$PATH" SOURCE_DATE_EPOCH=0 sh "$tmp/step.sh")
}
tarball=target/dist/svolder-9.9.9-source.tar.gz

failed=0
ok() { echo "source-test: ok: $1"; }
bad() { echo "source-test: FAIL: $1" >&2; failed=1; }

step good >/dev/null 2>&1 && [ -f "$tmp/good/$tarball" ] && ok "the step packs the tarball" || bad "the step packs the tarball"
said=$(sh "$here/check-source.sh" "$tmp/good/$tarball" 2>&1) && ok "the tarball passes check-source" || bad "the tarball passes check-source ($said)"
STUB_FAILS=1 step broken >/dev/null 2>&1 && bad "a failed cargo vendor ends the step" || ok "a failed cargo vendor ends the step"
[ ! -e "$tmp/broken/$tarball" ] && ok "a failed cargo vendor leaves no tarball" || bad "a failed cargo vendor leaves no tarball"

# tar writes the archive and then fails, as on a file it cannot read
mkdir -p "$tmp/badtar"
cat >"$tmp/badtar/tar" <<STUB
#!/bin/sh
$(command -v tar) "\$@" || exit
[ "\$1" != --sort=name ] || exit 2
STUB
chmod +x "$tmp/badtar/tar"
PATH="$tmp/badtar:$PATH" step tarfails >/dev/null 2>&1 && bad "a failed tar ends the step" || ok "a failed tar ends the step"
[ ! -e "$tmp/tarfails/$tarball" ] && ok "a failed tar leaves no tarball" || bad "a failed tar leaves no tarball"

# the installed tree's lines, in a folder with the binaries and the units but no indicator folder
{
    echo 'set -eu'
    echo 'name=svolder work=target/package bins=bins'
    echo 'mkdir -p "$work"'
    sed -n '/^ext=svolder-indicator/,/^doc=/p' "$here/package.sh"
} >"$tmp/tree.sh"
mkdir -p "$tmp/noext/bins" "$tmp/noext/systemd"
touch "$tmp/noext/bins/svolder" "$tmp/noext/bins/svolderd" "$tmp/noext/bins/svolder-sim" \
    "$tmp/noext/systemd/svolderd.service" "$tmp/noext/systemd/svolderd.socket"
(cd "$tmp/noext" && sh "$tmp/tree.sh") >/dev/null 2>&1 && bad "a missing indicator folder ends the packaging" || ok "a missing indicator folder ends the packaging"

for arch in x86_64 aarch64; do
    told=$(env -u MAKEFLAGS -u MFLAGS -u MAKELEVEL make -n -C "$here/.." static ARCH="$arch" SOURCE_DATE_EPOCH=1234567890 2>&1 \
        | grep 'cargo auditable build' | grep -c -e ' -e SOURCE_DATE_EPOCH=1234567890 ')
    [ "$told" = 1 ] && ok "the $arch build is told the commit's time" || bad "the $arch build is told the commit's time"
done
exit "$failed"
