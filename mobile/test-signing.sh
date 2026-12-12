#!/usr/bin/env bash
# CI-only rehearsal. Outputs, passwords and test certificates never enter the artifacts.
set -euo pipefail
cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/test"
cp sign.sh "$work/test/"
ln -s "$PWD/candidates" "$work/test/candidates"
cd "$work/test"
key="$(mktemp -d)"
trap 'rm -rf "$work" "$key"' EXIT
password="$(openssl rand -hex 20)"
TEST_PASSWORD="$password" keytool -genkeypair -keystore "$key/test.jks" -storepass:env TEST_PASSWORD -keyalg RSA \
  -keysize 2048 -validity 3 -alias preview -dname 'CN=Ephemeral CI verification'
printf '%s\n' "$password" | bash sign.sh apk "$key/test.jks" preview
printf '%s\n' "$password" | bash sign.sh aab "$key/test.jks" preview
test -s signed/Blue-Dragon-Mobile.apk
test -s signed/Blue-Dragon-Mobile.aab
echo 'Ephemeral APK and AAB signing rehearsal completed'
