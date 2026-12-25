#!/bin/sh
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
#
# check-source.sh <svolder-X.Y.Z-source.tar.gz>: the source tarball holds what an offline build
# needs, and keeps what the repository sets. Its .cargo/config.toml has the repository's test
# stack size and points cargo at vendor/, and vendor/ holds every registry crate of each
# Cargo.lock in the tarball. `make release-dry-run` runs it on the packages it built.
# Needs python3 3.11 or newer.
set -eu

[ $# = 1 ] || { echo "usage: check-source.sh <source.tar.gz>" >&2; exit 2; }
. "$(dirname "$(readlink -f "$0")")/../scripts/tmp-base.sh"
tmp=$(svtmp_dir source) || exit 1
trap 'rm -rf "$tmp"' EXIT
tar -xzf "$1" -C "$tmp"
python3 -I - "$tmp" <<'PY'
import pathlib, sys, tomllib

tops = [p for p in pathlib.Path(sys.argv[1]).iterdir() if p.is_dir()]
if len(tops) != 1:
    sys.exit(f'check-source: the tarball holds {len(tops)} top folders, not one')
top = tops[0]


def toml(path):
    try:
        return tomllib.loads(path.read_text(encoding='utf-8'))
    except (OSError, tomllib.TOMLDecodeError) as e:
        sys.exit(f'check-source: {path.relative_to(top)}: {e}')


config = toml(top / '.cargo' / 'config.toml')
if 'RUST_MIN_STACK' not in config.get('env', {}):
    sys.exit('check-source: .cargo/config.toml lost the [env] RUST_MIN_STACK of the repository')
if config.get('source', {}).get('vendored-sources', {}).get('directory') != 'vendor':
    sys.exit('check-source: .cargo/config.toml does not point [source.vendored-sources] at vendor')

missing, seen = [], 0
locks = [top / 'Cargo.lock', *top.glob('crates/*/Cargo.lock')]
for lock in locks:
    for package in toml(lock).get('package', []):
        if 'source' not in package:
            continue
        seen += 1
        name, version = package['name'], package['version']
        plain = top / 'vendor' / name / 'Cargo.toml'
        if (top / 'vendor' / f'{name}-{version}' / 'Cargo.toml').is_file():
            continue
        if not plain.is_file() or toml(plain)['package']['version'] != version:
            missing.append(f'{name} {version}')
if missing:
    sys.exit(f'check-source: vendor/ lacks {len(missing)} crates: {", ".join(sorted(set(missing))[:10])}')
if not seen:
    sys.exit('check-source: no registry crate in any Cargo.lock')
print(f'check-source: ok, {seen} locked crates in vendor/')
PY
