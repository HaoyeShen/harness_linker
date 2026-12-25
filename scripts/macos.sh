#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COPYFILE_DISABLE=1
ARCH=$(uname -m)
CONTENTS="dist/harness_linker.app/Contents"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources" build/AppIcon.iconset
swiftc -swift-version 5 -target "$ARCH-apple-macos14.0" mac/*.swift -o "$CONTENTS/MacOS/harness_linker"
cp scripts/Info.plist "$CONTENTS/"
cp build/{control.cjs,mcp.cjs,runner.cjs,ThirdPartyNotices.txt} "$CONTENTS/Resources/"
NODE=$(node -p process.execPath)
LICENSE="scripts/node-$(node -p process.versions.node)-LICENSE.txt"
if [ ! -f "$LICENSE" ]; then
  curl -fsSL "https://raw.githubusercontent.com/nodejs/node/v$(node -p process.versions.node)/LICENSE" -o "$LICENSE"
fi
cp "$LICENSE" "$CONTENTS/Resources/Node-LICENSE.txt"
if [[ $(lipo -archs "$NODE") == *" "* ]]; then
  lipo "$NODE" -thin "$ARCH" -output "$CONTENTS/MacOS/node"
else
  cp "$NODE" "$CONTENTS/MacOS/node"
fi
chmod 755 "$CONTENTS/MacOS/node"
if [ ! -f build/icon.png ] || [ scripts/icon.swift -nt build/icon.png ]; then
  swift scripts/icon.swift
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" build/icon.png --out "build/AppIcon.iconset/icon_${size}x${size}.png" >/dev/null
    sips -z "$((size*2))" "$((size*2))" build/icon.png --out "build/AppIcon.iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
fi
iconutil --convert icns build/AppIcon.iconset --output "$CONTENTS/Resources/AppIcon.icns"
codesign -fs - "$CONTENTS/MacOS/node"
codesign -fs - "$CONTENTS/.."
codesign --verify --deep --strict "$CONTENTS/.."
"$CONTENTS/MacOS/node" "$CONTENTS/Resources/control.cjs" --inspect
