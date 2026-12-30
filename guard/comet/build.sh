#!/bin/sh
# Builds two versions of Comet's pool: the one from August 2026 with the guard added, and the one its authors fixed.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../target/comet"
rm -rf "$out" && mkdir -p "$out"

build() {
  git clone -q https://github.com/CometDEX/comet-contracts-v1 "$out/$1"
  cd "$out/$1"
  git checkout -q "$2"
  if [ -n "$3" ]; then git apply "$3"; fi
  stellar contract build --package contracts --out-dir "$out/$1/out"
  mv "$out/$1/out/contracts.wasm" "$out/$1.wasm"
}

build guarded ef4cbfad0a35202ad267c14d163d2f362995a8d3 "$here/guard.patch"
build fixed b3a2d827ed6c158341f8e67ea91eb3b0395d3871
