#!/bin/bash
# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later

# The release build image (packaging/Dockerfile.build) is built once and stored on ghcr.io under a
# key computed from that file; the Makefile and the workflows name it through this script.
#   build-image.sh key                    the first 16 hex of the sha256 of Dockerfile.build (the
#                                         image's build context holds nothing else it reads)
#   build-image.sh ref [arch]             ghcr.io/rralex/svolder-build:KEY, with -amd64 or -arm64
#                                         after the key for an architecture (x86_64/amd64,
#                                         aarch64/arm64)
#   build-image.sh pull <arch> <tag>      pulls the stored image for the architecture and tags it
#                                         <tag> locally (a copy of that key already here is
#                                         used as it is); exits 3 when it is not on ghcr.io
#   build-image.sh --self-test            the key and the names, with no network (make release-notes-test)
# SVOLDER_BUILD_DOCKERFILE names another Dockerfile (the self-test uses it).
set -eu

here=$(cd "$(dirname "$0")" && pwd)
dockerfile=${SVOLDER_BUILD_DOCKERFILE:-$here/Dockerfile.build}
repo=ghcr.io/rralex/svolder-build

key() {
  local sum
  sum=$(sha256sum "$dockerfile") || return 1
  echo "${sum%"${sum#????????????????}"}"
}

# amd64 or arm64 for either spelling.
arch_tag() {
  case $1 in
    x86_64 | amd64) echo amd64 ;;
    aarch64 | arm64) echo arm64 ;;
    *) echo "build-image: unknown architecture '$1' (x86_64 or aarch64)" >&2; return 2 ;;
  esac
}

ref() {
  local k a
  k=$(key) || return 1
  if [ $# -ge 1 ] && [ -n "$1" ]; then
    a=$(arch_tag "$1") || return 2
    echo "$repo:$k-$a"
  else
    echo "$repo:$k"
  fi
}

pull() {
  [ $# -eq 2 ] || { echo "usage: build-image.sh pull <arch> <local-tag>" >&2; return 2; }
  local tag platform r
  tag=$(arch_tag "$1")
  platform=linux/$tag
  r=$(ref)
  # The key names the image's content: a copy of it already here (the release's pull step, which
  # holds the token) is the stored image, whatever the network says now.
  if [ "$(docker image inspect --format '{{.Architecture}}' "$r" 2>/dev/null || true)" = "$tag" ]; then
    docker tag "$r" "$2"
    return 0
  fi
  if ! docker pull --platform "$platform" "$r" >&2; then
    echo "build-image: the build image $r could not be pulled from ghcr.io (missing, private, or ghcr unreachable): if it is missing, run the build-image workflow first" >&2
    return 3
  fi
  docker tag "$r" "$2"
}

scratch=
self_test() {
  local d k1 k2 k3 me
  me=$here/build-image.sh
  d=$(mktemp -d "${TMPDIR:-/tmp}/build-image-test.XXXXXX")
  scratch=$d
  trap 'rm -rf "$scratch"' EXIT
  cp "$dockerfile" "$d/Dockerfile.build"
  k1=$(SVOLDER_BUILD_DOCKERFILE=$d/Dockerfile.build bash "$me" key)
  k2=$(SVOLDER_BUILD_DOCKERFILE=$d/Dockerfile.build bash "$me" key)
  [ "$k1" = "$k2" ] || { echo "build-image self-test: the key changed between two runs" >&2; return 1; }
  [ ${#k1} -eq 16 ] || { echo "build-image self-test: the key is not 16 characters: $k1" >&2; return 1; }
  echo "# one byte" >> "$d/Dockerfile.build"
  k3=$(SVOLDER_BUILD_DOCKERFILE=$d/Dockerfile.build bash "$me" key)
  [ "$k1" != "$k3" ] || { echo "build-image self-test: a one-byte change left the key as it was" >&2; return 1; }
  export SVOLDER_BUILD_DOCKERFILE=$d/Dockerfile.build
  [ "$(bash "$me" ref)" = "$repo:$k3" ] || { echo "build-image self-test: ref is wrong" >&2; return 1; }
  [ "$(bash "$me" ref x86_64)" = "$repo:$k3-amd64" ] || { echo "build-image self-test: ref x86_64 is wrong" >&2; return 1; }
  [ "$(bash "$me" ref arm64)" = "$repo:$k3-arm64" ] || { echo "build-image self-test: ref arm64 is wrong" >&2; return 1; }
  if bash "$me" ref sparc > /dev/null 2>&1; then
    echo "build-image self-test: an unknown architecture was accepted" >&2
    return 1
  fi
  if SVOLDER_BUILD_DOCKERFILE=$d/missing bash "$me" key > /dev/null 2>&1; then
    echo "build-image self-test: a missing Dockerfile gave a key" >&2
    return 1
  fi
  echo "build-image: self-test ok"
}

case ${1:-} in
  --self-test) self_test ;;
  key) key ;;
  ref) shift; ref "$@" ;;
  pull) shift; pull "$@" ;;
  *) echo "usage: build-image.sh key | --self-test | ref [arch] | pull <arch> <local-tag>" >&2; exit 2 ;;
esac
