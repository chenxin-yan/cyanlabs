#!/bin/bash
# Builds and locally signs only; registration and execution are separate, explicit steps.
set -euo pipefail
cd "$(dirname "$0")"
if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
    echo 'This launch probe targets the authorized Apple Silicon Mac only.' >&2
    exit 1
fi
build=$(mktemp -d "${TMPDIR:-/tmp}/os-sync-fileprovider-launch.XXXXXX")
app="$build/SyncSafetyLaunchProbe.app"
extension="$app/Contents/PlugIns/Provider.appex"
mkdir -p "$app/Contents/MacOS" "$extension/Contents/MacOS"
python3 - "$build" <<'PY'
import pathlib, plistlib, sys
build = pathlib.Path(sys.argv[1])
app = build / 'SyncSafetyLaunchProbe.app'
identifier = 'io.github.chenxin-yan.os.SyncSafetyLaunchProbe'
common = {'CFBundleVersion': '1', 'CFBundleShortVersionString': '1.0', 'LSMinimumSystemVersion': '13.0'}
host = dict(common, CFBundleIdentifier=identifier, CFBundleExecutable='LaunchProbe', CFBundlePackageType='APPL', LSUIElement=True)
provider = dict(common, CFBundleIdentifier=identifier + '.Provider', CFBundleExecutable='Provider', CFBundlePackageType='XPC!', NSExtension={
    'NSExtensionPointIdentifier': 'com.apple.fileprovider-nonui',
    'NSExtensionPrincipalClass': 'SyncSafetyProvider',
    'NSExtensionFileProviderSupportsEnumeration': True,
})
for path, data in [(app / 'Contents/Info.plist', host), (app / 'Contents/PlugIns/Provider.appex/Contents/Info.plist', provider),
                   (build / 'sandbox.plist', {'com.apple.security.app-sandbox': True}),
                   (build / 'host.plist', {'com.apple.security.app-sandbox': True, 'com.apple.developer.fileprovider.testing-mode': True})]:
    path.write_bytes(plistlib.dumps(data))
PY
printf 'BUILD_DIR=%s\nAPP=%s\n' "$build" "$app"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx13.0 -parse-as-library \
    Host.swift -o "$app/Contents/MacOS/LaunchProbe"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx13.0 -parse-as-library \
    -emit-executable -application-extension -module-name SyncSafetyProvider \
    -Xlinker -e -Xlinker _NSExtensionMain Provider.swift -o "$extension/Contents/MacOS/Provider"
codesign --force --sign - --entitlements "$build/sandbox.plist" "$extension"
codesign --force --sign - --entitlements "$build/host.plist" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
echo 'BUILD AND AD-HOC SIGNATURE CHECK PASSED; not registered or run'
