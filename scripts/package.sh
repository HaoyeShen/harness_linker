#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
APP=dist/harness_linker.app
codesign --verify --strict --deep "$APP"
VERSION=$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")
FILE="dist/harness_linker-$VERSION-macOS-$(uname -m).zip"
ditto -c -k --keepParent --norsrc "$APP" "$FILE"
check=$(mktemp -d)
trap 'rm -rf "$check"' EXIT
ditto -xk "$FILE" "$check"
codesign --verify --deep --strict "$check/harness_linker.app"
unzip -tq "$FILE"
ls -lh "$FILE"
