#!/usr/bin/env bash
# Local publishing preparation only. No uploads. Keystores stay outside this project.
set -euo pipefail
umask 077
if (( $# != 3 )); then
  echo 'Usage: bash mobile/sign.sh apk|aab /private/path/to/key.jks alias' >&2
  exit 2
fi
kind="$1"
key="$(realpath "$2")"
alias_name="$3"
cd "$(dirname "$0")"
case "$key" in
  "$PWD"/../*|"$(dirname "$PWD")"/*) echo "Keep your keystore outside the repository" >&2;exit 2 ;;
esac
test -r "$key"
case "$kind" in apk|aab) ;; *) exit 2 ;; esac
files=candidates
if [ -f SHA256SUMS.txt ]; then files=.; fi
(cd "$files" && sha256sum --check SHA256SUMS.txt)
mkdir -p signed
src="$files/Blue-Dragon-Mobile-unsigned.$kind"
dst="signed/Blue-Dragon-Mobile.$kind"
test ! -e "$dst" || { echo "Move the previous output first." >&2; exit 1; }
tmp="$(mktemp -d signed/work.XXXXXX)"
trap 'rm -rf "$tmp"' EXIT
if [ "$kind" = apk ]; then
  sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
  "$tools/zipalign" -c -P 16 4 "$src"
  "$tools/apksigner" sign --ks "$key" --ks-key-alias "$alias_name" --out "$tmp/package.apk" "$src"
  "$tools/apksigner" verify --verbose --print-certs "$tmp/package.apk"
  "$tools/zipalign" -c -P 16 4 "$tmp/package.apk"
else
  jarsigner -keystore "$key" -signedjar "$tmp/package.aab" "$src" "$alias_name"
  jarsigner -verify -verbose -certs "$tmp/package.aab" >"$tmp/signature.txt"
  LC_ALL=C jarsigner -J-Duser.language=en -verify "$tmp/package.aab" | grep -F 'jar verified.'
  keytool -printcert -jarfile "$tmp/package.aab"
fi
mv -n "$tmp/package.$kind" "$dst"
sha256sum "$dst" >"$dst.sha256"
echo "Signed and verified $dst. No upload was performed."
