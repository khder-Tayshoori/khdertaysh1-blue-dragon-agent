#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
mkdir -p candidates
cp app/build/outputs/apk/debug/app-debug.apk candidates/Blue-Dragon-Mobile-preview.apk
cp app/build/outputs/apk/release/app-release-unsigned.apk candidates/Blue-Dragon-Mobile-unsigned.apk
cp app/build/outputs/bundle/release/app-release.aab candidates/Blue-Dragon-Mobile-unsigned.aab
mkdir -p candidates/store
cp store/*.md candidates/store/
cp README.md candidates/README.md
cp sign.sh candidates/sign.sh
cd candidates
"$tools/apksigner" verify --verbose Blue-Dragon-Mobile-preview.apk
for apk in *.apk; do
  "$tools/zipalign" -c -P 16 4 "$apk"
  "$tools/aapt2" dump badging "$apk" | grep -E '^package:|^sdkVersion:|^targetSdkVersion:|^native-code:|^application-label:'
done
python3 - <<'PY'
import zipfile, pathlib
for p in pathlib.Path('.').glob('*.a*'):
    with zipfile.ZipFile(p) as z:
        assert z.testzip() is None
        prefix='base/' if p.suffix=='.aab' else ''
        for asset in ['phone.js','app.js','index.html','phone.css','privacy.md','talk.js','apps.js','services.json']:
            assert prefix+'assets/'+asset in z.namelist(),asset
        for arch in ['arm64-v8a','x86_64']:
            for name in ['libdragon_bridge.so','libdragon_studio.so']:
                entry=prefix+'lib/'+arch+'/'+name
                assert z.getinfo(entry).file_size>1000,entry
        assert not any(s.endswith(('.jks','.p12','.keystore','.pem')) for s in z.namelist())
        print("Verified", p.name, p.stat().st_size)
PY
sha256sum *.apk *.aab > SHA256SUMS.txt
