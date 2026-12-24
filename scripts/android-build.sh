#!/usr/bin/env bash
# Builds the debug APK with the Java runtime that ships with Android Studio.
set -euo pipefail
cd "$(dirname "$0")/../apps/android/android"
export JAVA_HOME="${JAVA_HOME:-/c/Program Files/Android/Android Studio/jbr}"
export ANDROID_HOME="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
./gradlew assembleDebug --console=plain -q
mkdir -p ../../../release/android
cp app/build/outputs/apk/debug/app-debug.apk ../../../release/android/CruzVenta-prueba.apk
ls -la ../../../release/android
