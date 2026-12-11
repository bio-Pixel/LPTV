#!/bin/bash
set -euo pipefail

CAST_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$CAST_ROOT"

CODEX_SDK="/Users/panxu/Documents/Codex/2026-12-04/mac-android-apk-chiq-chiq-55q2f/work/android-sdk"
CODEX_JDK="$(find "/Users/panxu/Documents/Codex/2026-12-04/mac-android-apk-chiq-chiq-55q2f/work/toolchain" -maxdepth 3 -type d -name Home 2>/dev/null | head -n 1)"

JAVA_HOME="${JAVA_HOME:-$CODEX_JDK}"
BUILD_TOOLS="${BUILD_TOOLS:-$CODEX_SDK/build-tools/30.0.3}"
ANDROID_JAR="${ANDROID_JAR:-$CODEX_SDK/platforms/android-19/android.jar}"

export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

mkdir -p .private build app/src/main/res/drawable
chmod 700 .private

if [[ ! -f app/src/main/res/drawable/ic_launcher.png ]]; then
  cp "$CAST_ROOT/../assets/icons/lptv-app-180.png" app/src/main/res/drawable/ic_launcher.png
fi

if [[ ! -f .private/panhome-cast.jks ]]; then
  (umask 077; openssl rand -hex 24 > .private/pass)
  keytool -genkeypair -storetype JKS -alias panhomecast \
    -keyalg RSA -keysize 3072 -validity 10000 \
    -dname "CN=Pan Home TV Cast" \
    -keystore .private/panhome-cast.jks \
    -storepass:file .private/pass -keypass:file .private/pass
  chmod 600 .private/panhome-cast.jks
fi

STAGE="$(mktemp -d build/stage.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/classes" "$STAGE/dex" "$STAGE/gen"

# 1. Package resources & generate R.java if needed
"$BUILD_TOOLS/aapt" package -f -m -J "$STAGE/gen" \
  -M app/src/main/AndroidManifest.xml \
  -I "$ANDROID_JAR" \
  -S app/src/main/res \
  -F "$STAGE/resources.ap_"

# 2. Compile pure Java 7 bytecode against Android API 19
find app/src/main/java "$STAGE/gen" -name '*.java' > "$STAGE/sources.txt"
javac -encoding UTF-8 -source 7 -target 7 \
  -bootclasspath "$ANDROID_JAR" \
  -d "$STAGE/classes" @"$STAGE/sources.txt"

# 3. Convert to Dalvik DEX compatible with Android 4.4.2 (min-api 19)
jar cf "$STAGE/classes.jar" -C "$STAGE/classes" .
"$BUILD_TOOLS/d8" --min-api 19 --lib "$ANDROID_JAR" --output "$STAGE/dex" "$STAGE/classes.jar"

# 4. Assemble, zipalign, and sign (APK v1 JAR + v2)
cp "$STAGE/resources.ap_" "$STAGE/unsigned.apk"
(cd "$STAGE/dex" && zip -q -0 ../unsigned.apk classes.dex)
"$BUILD_TOOLS/zipalign" -f 4 "$STAGE/unsigned.apk" "$STAGE/aligned.apk"

APK="build/PanHomeTV-Cast-Universal-Lite-api19-armv7.apk"
"$BUILD_TOOLS/apksigner" sign \
  --min-sdk-version 19 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --ks .private/panhome-cast.jks \
  --ks-key-alias panhomecast \
  --ks-pass file:.private/pass \
  --out "$APK" "$STAGE/aligned.apk"

# 5. Verify signature, zipalign, manifest badging, and SHA-256
"$BUILD_TOOLS/apksigner" verify --min-sdk-version 19 --verbose --print-certs "$APK" > build/signature.txt
"$BUILD_TOOLS/aapt" dump badging "$APK" > build/manifest.txt
"$BUILD_TOOLS/zipalign" -c 4 "$APK"
shasum -a 256 "$APK" > build/sha256.txt

echo "=== BUILD COMPLETE ==="
ls -lh "$APK"
cat build/sha256.txt
grep -E "package:|sdkVersion:|targetSdkVersion:|uses-permission:" build/manifest.txt
grep -E "Verified using v1|Verified using v2|Signer #1 certificate DN" build/signature.txt
