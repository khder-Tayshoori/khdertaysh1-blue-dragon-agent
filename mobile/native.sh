#!/usr/bin/env bash
# Compile the same locked Rust tree as a private Android shared library.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_LATEST_HOME:-}}"
: "${ndk:?Set ANDROID_NDK_HOME to a current Android NDK}"
bin="$(find "$ndk/toolchains/llvm/prebuilt" -mindepth 1 -maxdepth 1 -type d | sort | head -1)/bin"
tmp="$root/target/mobile-crate"
mkdir -p "$tmp"
cp Cargo.lock VERSION build.rs "$tmp/"
for dir in src skills; do ln -sfn "$root/$dir" "$tmp/$dir"; done
python3 - <<'PY'
from pathlib import Path
manifest = Path('Cargo.toml').read_text()
head, tail = manifest.split('[[bin]]', 1)
head = head.replace('[package]', '[package]\nautobins = false')
tail = tail.replace('name = "blue-dragon"', 'name = "dragon_studio"\ncrate-type = ["cdylib"]', 1)
Path('target/mobile-crate/Cargo.toml').write_text(head + '[lib]' + tail)
PY
for abi in "$@"; do
  case "$abi" in
    arm64-v8a) arch=aarch64 ;;
    x86_64) arch=x86_64 ;;
    *) echo "Unsupported ABI" >&2; exit 2 ;;
  esac
  target="$arch-linux-android"
  cc="$bin/$target${ANDROID_API:-26}-clang"
  key="${target//-/_}"
  export "CARGO_TARGET_${key^^}_LINKER=$cc" "CC_$key=$cc" "AR_$key=$bin/llvm-ar"
  export "CARGO_TARGET_${key^^}_RUSTFLAGS=-A dead_code -C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,-soname,libdragon_studio.so"
  export CARGO_TARGET_DIR="$root/target/mobile-native"
  cargo build --manifest-path "$tmp/Cargo.toml" --lib --features mobile-runtime --locked --release --target "$target"
  dest="$root/mobile/app/src/main/jniLibs/$abi"
  mkdir -p "$dest"
  "$bin/llvm-strip" --strip-unneeded "$CARGO_TARGET_DIR/$target/release/libdragon_studio.so" -o "$dest/libdragon_studio.so"
  "$cc" -fPIC -shared -O2 -Wall -Wextra -Werror -fvisibility=hidden -Wl,-z,max-page-size=16384 \
    -Wl,-z,defs -Wl,-soname,libdragon_bridge.so mobile/bridge.c -L"$dest" -ldragon_studio -o "$dest/libdragon_bridge.so"
  for lib in "$dest"/*.so; do
    "$bin/llvm-readelf" -lW "$lib" | awk '$1=="LOAD" {count++; if ($NF!="0x4000" && $NF!="0x10000") bad=1} END {exit (!count||bad)}'
  done
done
