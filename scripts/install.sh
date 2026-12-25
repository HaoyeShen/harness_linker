#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="$PWD/dist/harness_linker.app"
DST="$HOME/Applications/harness_linker.app"
mkdir -p "$HOME/Applications"
if [ ! -e "$SRC" ]; then npm run build; fi
codesign --verify --strict --deep "$SRC"
if [ -e "$DST" ]; then
  if [[ $(plutil -extract CFBundleIdentifier raw "$DST/Contents/Info.plist") != local.harness-linker.console ]]; then
    echo '已有其他同名应用，未覆盖' >&2; exit 1
  fi
  if pgrep -x harness_linker >/dev/null; then
    echo '请先退出正在运行的 harness_linker' >&2; exit 1
  fi
fi
stage=$(mktemp -d "$HOME/Applications/.hl-XXXXXX")
ditto "$SRC" "$stage/harness_linker.app"
codesign --verify --strict --deep "$stage/harness_linker.app"
if [ -e "$DST" ]; then mv "$DST" "$stage/previous.app"; fi
if ! mv "$stage/harness_linker.app" "$DST"; then
  if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" "$DST"; fi
  exit 1
fi
if [ -e "$stage/previous.app" ]; then rm -rf "$stage/previous.app"; fi
rmdir "$stage"
echo "$DST"
if [ "$#" -gt 0 ]; then
  "$DST/Contents/MacOS/node" "$DST/Contents/Resources/control.cjs" --install "$@"
fi
