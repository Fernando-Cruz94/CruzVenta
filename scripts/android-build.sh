#!/usr/bin/env bash
# Builds the Android app with the Java runtime that ships with Android Studio.
# "debug" is for the checks; "release" is the signed installer.
set -euo pipefail
kind="${1:-debug}"
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/apps/android/android"
export JAVA_HOME="${JAVA_HOME:-/c/Program Files/Android/Android Studio/jbr}"
export ANDROID_HOME="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
if [ "$kind" = debug ]; then
  ./gradlew assembleDebug --console=plain -q
  ls -la app/build/outputs/apk/debug/app-debug.apk
else
  [ -f keystore.properties ] || { echo "The signing key is missing: apps/android/android/keystore.properties" >&2; exit 1; }
  ./gradlew assembleRelease --console=plain -q
  version="$(node -p "require('$(cygpath -m "$root" 2>/dev/null || echo "$root")/apps/android/package.json').version")"
  mkdir -p "$root/release/android"
  cp app/build/outputs/apk/release/app-release.apk "$root/release/android/CruzVenta-$version.apk"
  ls -la "$root/release/android"
fi
