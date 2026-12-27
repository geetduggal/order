#!/usr/bin/env bash
# Build Order and sideload it to a connected iPhone WITHOUT needing Xcode's
# GUI account for signing.
#
# Why this exists: command-line `xcodebuild` (what `scripts/build-ios.sh` /
# `tauri ios build` drive) CANNOT do automatic signing with a free "Personal
# Team" — it fails with "No Accounts", because free-team provisioning is only
# available through the Xcode GUI. This script sidesteps that: it builds the app
# UNSIGNED (`tauri ios build --no-sign`, which still runs the Rust build via
# Tauri's own RPC), then codesigns the .app OFFLINE with the Xcode-managed
# provisioning profile already on disk + the Apple Development certificate.
# Offline signing needs no live account, so it works headless.
#
# Prereq: a provisioning profile for the bundle id must already exist on disk.
# Xcode creates one automatically the first time you Run (⌘R) the app on the
# device, and refreshes it (free-team profiles expire ~7 days). If none is
# found, this script tells you to do that once.
#
# Usage: scripts/sideload-ios.sh [DEVICE_ID]
#   DEVICE_ID defaults to the first connected iPhone (from `devicectl`).
set -euo pipefail
cd "$(dirname "$0")/.."

BUNDLE_ID="com.geetduggal.order"

# ── Re-apply tracked native iOS sources ─────────────────────────────────────
# src-tauri/gen/apple/ is generated + git-ignored, so hand-written native code
# there is disposable. We keep the master copies in the TRACKED
# src-tauri/ios-native/ and copy them into the generated Sources dir before each
# build. xcodegen's `sources: - path: Sources` glob compiles them automatically,
# so a full `tauri ios` regen can never lose them — the next sideload restores
# them. (Currently: OrderKeyboardAccessory.mm — the note-editor keyboard bar.)
NATIVE_SRC="$PWD/src-tauri/ios-native"
NATIVE_DST="$PWD/src-tauri/gen/apple/Sources/order"
if [ -d "$NATIVE_SRC" ]; then
  mkdir -p "$NATIVE_DST"
  shopt -s nullglob
  injected=0
  for f in "$NATIVE_SRC"/*.mm "$NATIVE_SRC"/*.m "$NATIVE_SRC"/*.swift "$NATIVE_SRC"/*.h; do
    cp "$f" "$NATIVE_DST/" && echo "==> Injected native source: $(basename "$f")" && injected=1
  done
  shopt -u nullglob
  # `tauri ios build` reuses the cached .xcodeproj and does NOT re-glob Sources,
  # so a newly-injected file wouldn't compile. Re-run xcodegen (from the tracked
  # project.yml, whose `sources: Sources` glob now sees the file) to rebuild the
  # pbxproj. Reproduces Tauri's own project incl. the Rust build phase, plus ours.
  if [ "$injected" = 1 ] && command -v xcodegen >/dev/null 2>&1; then
    # project.yml ships deploymentTarget iOS 14.0, but current Xcode rejects
    # anything below 15.0 (Tauri patches this after its own generation). Bump it
    # so our xcodegen run produces a buildable project. Idempotent.
    /usr/bin/sed -i '' 's/iOS: 14\.0/iOS: 15.0/' "$PWD/src-tauri/gen/apple/project.yml" 2>/dev/null || true
    ( cd "$PWD/src-tauri/gen/apple" && xcodegen generate >/dev/null ) \
      && echo "==> Regenerated Xcode project (xcodegen) with native sources"
  fi
fi

echo "==> Building unsigned app (tauri ios build --no-sign)…"
# Tauri embeds the web frontend into the Rust binary at COMPILE time — its
# build script (tauri_build::build) processes `dist` into
# target/…/build/order-*/out and the binary bakes THAT in. On a frontend-only
# change the build script's rerun-if-changed doesn't reliably fire, so the
# binary keeps a STALE frontend and the app ignores every TS/CSS fix. Nuke the
# order build-script output so it re-processes the freshly-built dist.
rm -rf src-tauri/target/aarch64-apple-ios/*/build/order-*
# …AND force xcodebuild to relink the Order binary. It doesn't treat the
# script-phase-produced libapp.a as a link input, so once the first binary is
# built it's never relinked — the app freezes on that build no matter how many
# times libapp.a is rebuilt. Nuke DerivedData so the executable is rebuilt from
# the current libapp.a every time.
rm -rf "$HOME"/Library/Developer/Xcode/DerivedData/order-*
pnpm tauri ios build --no-sign --ci

# Sign Tauri's canonical unsigned export (Order.ipa), NOT the DerivedData
# product — the DerivedData path isn't reliable (and we nuke it above), whereas
# Tauri's Order.ipa is always the freshly-relinked app.
TAURI_IPA="$PWD/src-tauri/gen/apple/build/arm64/Order.ipa"
[ -f "$TAURI_IPA" ] || { echo "!! $TAURI_IPA not found (build failed?)"; exit 1; }
EXTRACT=$(mktemp -d)
( cd "$EXTRACT" && unzip -q "$TAURI_IPA" )
APP="$EXTRACT/Payload/Order.app"
[ -d "$APP" ] || { echo "!! Order.app not found inside Tauri's Order.ipa"; exit 1; }
echo "==> Built (Tauri export): $APP"

# Find a valid provisioning profile whose application-identifier ends in the
# bundle id. Newest file wins.
PROFILE=""
while IFS= read -r p; do
  security cms -D -i "$p" >/tmp/_order_pp.plist 2>/dev/null || continue
  appid=$(/usr/libexec/PlistBuddy -c "Print :Entitlements:application-identifier" /tmp/_order_pp.plist 2>/dev/null || true)
  case "$appid" in
    *".$BUNDLE_ID") PROFILE="$p"; break ;;
  esac
done < <(ls -t "$HOME"/Library/Developer/Xcode/UserData/Provisioning\ Profiles/*.mobileprovision \
                "$HOME"/Library/MobileDevice/Provisioning\ Profiles/*.mobileprovision 2>/dev/null)

if [ -z "$PROFILE" ]; then
  echo "!! No provisioning profile found for $BUNDLE_ID."
  echo "   Open the project in Xcode and Run (⌘R) once on your iPhone to have"
  echo "   Xcode generate one, then re-run this script."
  exit 1
fi
echo "==> Profile: $PROFILE"

IDENTITY=$(security find-identity -v -p codesigning | awk -F'"' '/Apple Development/{print $2; exit}')
[ -n "$IDENTITY" ] || { echo "!! No 'Apple Development' signing identity in the keychain"; exit 1; }
echo "==> Identity: $IDENTITY"

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/Payload"
cp -R "$APP" "$STAGE/Payload/Order.app"
cp "$PROFILE" "$STAGE/Payload/Order.app/embedded.mobileprovision"
security cms -D -i "$PROFILE" >"$STAGE/pp.plist"
/usr/libexec/PlistBuddy -x -c "Print :Entitlements" "$STAGE/pp.plist" >"$STAGE/ent.plist"

echo "==> Signing…"
codesign --force --sign "$IDENTITY" --entitlements "$STAGE/ent.plist" --generate-entitlement-der "$STAGE/Payload/Order.app"
codesign --verify --strict "$STAGE/Payload/Order.app"

IPA="src-tauri/gen/apple/build/arm64/Order-signed.ipa"
mkdir -p "$(dirname "$IPA")"; rm -f "$IPA"
( cd "$STAGE" && zip -qr "$OLDPWD/$IPA" Payload )
echo "==> Signed IPA: $IPA"

DEVICE="${1:-}"
if [ -z "$DEVICE" ]; then
  # Any paired iPhone (state may read "connected" OR "available (paired)").
  # `|| true` so a no-match doesn't trip `set -e` before the guard below.
  DEVICE=$(xcrun devicectl list devices 2>/dev/null \
    | grep -iE 'iphone' \
    | grep -oiE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}' \
    | head -1 || true)
fi
[ -n "$DEVICE" ] || { echo "!! No connected iPhone found. Pass a device id, or connect the phone."; exit 1; }
echo "==> Installing to device ${DEVICE}…"
xcrun devicectl device install app --device "$DEVICE" "$IPA"
# Installing over a RUNNING app doesn't restart it, so the phone keeps executing
# the old instance. Force a fresh launch so the new build actually runs.
echo "==> Relaunching…"
xcrun devicectl device process launch --terminate-existing --device "$DEVICE" com.geetduggal.order >/dev/null 2>&1 || true
echo "==> Done — Order is on your phone."
