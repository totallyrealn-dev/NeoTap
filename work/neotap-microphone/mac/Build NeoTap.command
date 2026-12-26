#!/bin/bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")" && pwd)"
if [ "$(uname -s)" != "Darwin" ]; then
  echo "Run this builder on your MacBook Neo, after Xcode finishes installing."
  exit 1
fi
if ! /usr/bin/xcode-select -p >/dev/null 2>&1; then
  echo "Xcode or Apple's Command Line Tools are not ready."
  echo "Finish Xcode's installation and first-launch setup, then run this again."
  exit 1
fi
if ! compiler="$(/usr/bin/xcrun --find swiftc 2>/dev/null)"; then
  echo "Swift is not ready. Open Xcode, finish its first-launch setup, and retry."
  exit 1
fi
if ! sdk="$(/usr/bin/xcrun --sdk macosx --show-sdk-path 2>/dev/null)"; then
  echo "The macOS SDK is not ready. Finish Xcode setup and retry."
  exit 1
fi

build_root="$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/neotap-build.XXXXXX")"
bundle="$build_root/NeoTap.app"
echo "Preparing the verified Sparkle updater framework…"
sparkle_root="$(/bin/bash "$source_dir/Fetch Sparkle.command")"
/bin/mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources" "$bundle/Contents/Frameworks"
/usr/bin/ditto "$sparkle_root/Sparkle.framework" "$bundle/Contents/Frameworks/Sparkle.framework"
/bin/cp "$source_dir/Info.plist" "$bundle/Contents/Info.plist"
feed_url="$(/usr/bin/plutil -extract feedURL raw -o - "$source_dir/UpdateConfiguration.json")"
public_key="$(/usr/bin/plutil -extract publicEDKey raw -o - "$source_dir/UpdateConfiguration.json")"
if [ -n "$feed_url" ] && [ -n "$public_key" ]; then
  /usr/bin/plutil -insert SUFeedURL -string "$feed_url" "$bundle/Contents/Info.plist"
  /usr/bin/plutil -insert SUPublicEDKey -string "$public_key" "$bundle/Contents/Info.plist"
fi
for asset in NeoTap.html core.js native-engine.js AppIcon.icns Sparkle-LICENSE.txt; do
  /bin/cp "$source_dir/$asset" "$bundle/Contents/Resources/$asset"
done

echo "Building NeoTap for your Mac…"
"$compiler" -swift-version 5 -O -target arm64-apple-macosx14.0 -sdk "$sdk" \
  "$source_dir/main.swift" "$source_dir/StartupPolicy.swift" "$source_dir/ApplicationActions.swift" \
  "$source_dir/UpdateSupport.swift" "$source_dir/NeoTapUpdater.swift" -o "$bundle/Contents/MacOS/NeoTap" \
  -F "$sparkle_root" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
  -framework AppKit -framework AVFoundation -framework ApplicationServices \
  -framework JavaScriptCore -framework WebKit -framework ServiceManagement -framework UniformTypeIdentifiers
/usr/bin/plutil -lint "$bundle/Contents/Info.plist"
/usr/bin/codesign --force --sign - --identifier org.neotap.microphone "$bundle"
/usr/bin/codesign --verify --strict "$bundle"

echo "Checking the native app before installation…"
"$bundle/Contents/MacOS/NeoTap" --self-test

if [ "${NEOTAP_BUILD_ONLY:-0}" = "1" ]; then
  release_dir="${NEOTAP_RELEASE_DIR:?Set NEOTAP_RELEASE_DIR for a release build}"
  /bin/mkdir -p "$release_dir"
  app_version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$bundle/Contents/Info.plist")"
  /usr/bin/ditto -c -k --sequesterRsrc --keepParent "$bundle" "$release_dir/NeoTap-$app_version.app.zip"
  echo "Prebuilt application archive: $release_dir/NeoTap-$app_version.app.zip"
  exit 0
fi

destination="$HOME/Applications/NeoTap.app"
/bin/mkdir -p "$HOME/Applications"
if [ -e "$destination" ]; then
  existing_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$destination/Contents/Info.plist" 2>/dev/null || true)"
  if [ "$existing_id" != "org.neotap.microphone" ]; then
    echo "There is already a different app at $destination. Nothing was replaced."
    echo "The new build is available at: $bundle"
    exit 1
  fi
  if /usr/bin/pgrep -x NeoTap >/dev/null 2>&1; then
    echo "Quit NeoTap from its menu bar icon, then run this builder again."
    echo "The checked build is available at: $bundle"
    exit 1
  fi
  backup="$HOME/Applications/NeoTap.previous.$(/bin/date +%Y%m%d-%H%M%S).$$.app"
  /bin/mv "$destination" "$backup"
  echo "Previous app kept at: $backup"
fi
/usr/bin/ditto "$bundle" "$destination"
echo "Installed: $destination"
echo "Saved training stays in ~/Library/Application Support/NeoTap/Profile.json."
echo "This version opens at login and starts listening on launch by default."
echo "You can turn either option off under Startup or from the menu bar."
echo "Opening NeoTap. Use its hand icon in the menu bar to pause or quit."
/usr/bin/open "$destination"
