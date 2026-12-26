#!/bin/sh
# Build the Hermes bundle, route frames and resources before running XcodeGen.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
cd "$root"
pnpm exec bake build --target ios --viewport 393x852
native_app="$root/dist/ios/native-app"
test -f "$native_app/settings.yml" || { echo "Set app in bake.config.ts for the iOS host." >&2; exit 1; }
rm -rf "$here/App/BakeNativeBrand.xcassets"
if [ -d "$native_app/BakeNativeBrand.xcassets" ]; then
  cp -R "$native_app/BakeNativeBrand.xcassets" "$here/App/BakeNativeBrand.xcassets"
fi
rm -rf "$here/App/Bundle"
mkdir -p "$here/App/Bundle"
cp dist/ios/app.hbc dist/ios/app.css dist/ios/*.baked dist/ios/manifest.json dist/ios/THIRD_PARTY_NOTICES.txt dist/ios/THIRD_PARTY_NOTICES.json "$here/App/Bundle/"
for dir in chunks frames assets fonts; do
  if [ -d "dist/ios/$dir" ]; then
    cp -R "dist/ios/$dir" "$here/App/Bundle/"
  fi
done
if [ -d "$here/ThreadDesk.xcodeproj" ]; then
  # The set of Swift sources changes when the app starts or stops using a registry module.
  (cd "$here" && xcodegen generate)
else
  echo "==> ios/App/Bundle ready. Next: cd ios && xcodegen generate && open ThreadDesk.xcodeproj"
fi
