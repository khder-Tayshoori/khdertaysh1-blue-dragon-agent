#!/usr/bin/env bash
# Local development APK using only an installed Android SDK and JDK.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Set ANDROID_HOME to your SDK directory}}"
tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
platform="$sdk/platforms/android-35/android.jar"
test -f "$platform" || { echo "Install platforms;android-35 first" >&2; exit 1; }
out=../target/companion
mkdir -p "$out"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/dex"
javac -encoding UTF-8 --release 8 -classpath "$platform" -d "$tmp/classes" Companion.java VoiceController.java
jar cf "$tmp/code.jar" -C "$tmp/classes" .
"$tools/d8" --lib "$platform" --min-api 26 --output "$tmp/dex" "$tmp/code.jar"
"$tools/aapt2" link -o "$tmp/base.apk" -I "$platform" --manifest AndroidManifest.xml
zip -qj "$tmp/base.apk" "$tmp/dex/classes.dex"
"$tools/zipalign" -f 4 "$tmp/base.apk" "$tmp/aligned.apk"
keytool -genkeypair -keystore "$tmp/debug.jks" -keyalg RSA -keysize 2048 -alias debug \
  -validity 30 -storepass android -keypass android -dname 'CN=Blue Dragon Local Debug'
apk="$out/blue-dragon-companion-debug.apk"
"$tools/apksigner" sign --ks "$tmp/debug.jks" --ks-pass pass:android --out "$apk" "$tmp/aligned.apk"
"$tools/apksigner" verify "$apk"
echo "$apk"
