#!/usr/bin/env bash
# Checks a packaged Shoal.app before anyone runs it: the ad-hoc signature,
# the bundle's name and icon, and the native modules for the bundle's own
# architecture (node-pty for the terminal, better-sqlite3 for the databases).
#
# The macOS workflow runs it on every .app electron-builder made (Apple
# silicon and Intel, built on the same runner). Locally, on a Mac:
#
#   npm run build:mac && bash scripts/check-mac-app.sh release/mac-arm64/Shoal.app
set -euo pipefail

app="${1:?usage: check-mac-app.sh /path/to/Shoal.app}"
fail() {
  echo "::error::${app}: $*"
  exit 1
}
[ -d "$app" ] || fail "no such bundle"

main="$app/Contents/MacOS/Shoal"
arch="$(lipo -archs "$main")"
case "$arch" in
  arm64) node_arch=arm64 ;;
  x86_64) node_arch=x64 ;;
  *) fail "unexpected architecture '$arch' in the main binary" ;;
esac
echo "$app: $arch"

# Ad-hoc signed as a whole. Flipping the Electron fuses rewrites the main
# binary, and Apple silicon kills a binary whose signature does not match;
# a bundle with a broken seal is also reported as "damaged" by Gatekeeper.
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv "$app" 2>&1 | grep -q 'Signature=adhoc' || fail "not ad-hoc signed"

plist="$app/Contents/Info.plist"
name="$(/usr/libexec/PlistBuddy -c 'Print CFBundleName' "$plist")"
[ "$name" = "Shoal" ] || fail "CFBundleName is '$name'"
category="$(/usr/libexec/PlistBuddy -c 'Print LSApplicationCategoryType' "$plist")"
[ "$category" = "public.app-category.developer-tools" ] || fail "category is '$category'"
echo "LSMinimumSystemVersion: $(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' "$plist")"
icon="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIconFile' "$plist")"
[ -f "$app/Contents/Resources/${icon%.icns}.icns" ] || fail "icon $icon missing"

modules="$app/Contents/Resources/app.asar.unpacked/node_modules"

pty="$modules/node-pty/prebuilds/darwin-$node_arch"
[ -f "$pty/pty.node" ] || fail "node-pty has no darwin-$node_arch prebuild"
# npm ci runs no install scripts here (.npmrc), and without the execute bit
# every pseudo-terminal fails with "posix_spawnp failed".
[ -x "$pty/spawn-helper" ] || fail "node-pty's spawn-helper is not executable"
others="$(ls "$modules/node-pty/prebuilds" | grep -vx "darwin-$node_arch" || true)"
[ -z "$others" ] || fail "node-pty prebuilds for other systems shipped: $others"

sqlite="$modules/better-sqlite3/prebuilds/darwin-$node_arch.node"
[ -f "$sqlite" ] || fail "better-sqlite3 has no darwin-$node_arch prebuild"
others="$(ls "$modules/better-sqlite3/prebuilds" | grep -vx "darwin-$node_arch.node" || true)"
[ -z "$others" ] || fail "better-sqlite3 prebuilds for other systems shipped: $others"

for binary in "$pty/pty.node" "$pty/spawn-helper" "$sqlite"; do
  lipo -archs "$binary" | grep -qw "$arch" || fail "${binary#"$app"/} is not $arch"
done

echo "OK: $app"
