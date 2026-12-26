#!/bin/bash
set -euo pipefail
source_dir="$(cd "$(dirname "$0")" && pwd)"
lock="$source_dir/Sparkle.lock.json"
version="$(/usr/bin/plutil -extract version raw -o - "$lock")"
archive_url="$(/usr/bin/plutil -extract url raw -o - "$lock")"
expected_sha="$(/usr/bin/plutil -extract sha256 raw -o - "$lock")"
cache="$HOME/Library/Caches/NeoTap/Sparkle/$version"
/bin/mkdir -p "$cache"
archive="$cache/Sparkle.tar.xz"
if [ ! -f "$archive" ] || [ "$(/usr/bin/shasum -a 256 "$archive" | /usr/bin/awk '{print $1}')" != "$expected_sha" ]; then
  /usr/bin/curl --proto '=https' --tlsv1.2 --fail --location --retry 2 "$archive_url" -o "$archive.download"
  actual_sha="$(/usr/bin/shasum -a 256 "$archive.download" | /usr/bin/awk '{print $1}')"
  if [ "$actual_sha" != "$expected_sha" ]; then
    echo "Sparkle download did not match its pinned checksum." >&2
    exit 1
  fi
  /bin/mv "$archive.download" "$archive"
fi
if [ ! -d "$cache/Sparkle.framework" ]; then
  /usr/bin/tar -xJf "$archive" -C "$cache"
fi
if [ ! -d "$cache/Sparkle.framework" ]; then
  echo "The verified Sparkle archive is missing Sparkle.framework." >&2
  exit 1
fi
/usr/bin/codesign --verify --deep --strict "$cache/Sparkle.framework"
printf '%s\n' "$cache"
