#!/bin/bash
# Builds the ORIGINAL phone app (T3 Code, pingdotgg/t3code at 75d6e3a06e) for the look comparison,
# as ONE job on a Mac. arm64-v8a, release variant with the JavaScript inside, signed with the debug
# key of the project's template. Nothing is signed in or uploaded; no telemetry, push or update keys.
#
#   build-original-android.sh <own new folder> <ANDROID_HOME> <JAVA_HOME of 17+> [free GiB to keep, default 130]
#
# Everything it writes, caches too, is under <own new folder>: HOME points into it. ~/.t3, ~/.gradle
# and ~/.expo are neither read nor written. To clean up, delete that folder.
# An SDK or NDK part that is not installed is never downloaded: Gradle stops and names it.
# Exit: 0 = APK at <folder>/original.apk, 3 = too little space, 4 = something is missing (one line says what).
set -euo pipefail
ROOT=$1; export ANDROID_HOME=$2 JAVA_HOME=$3; KEEP=${4:-130}
COMMIT=75d6e3a06e2d2035a5d5ea665cd58f85ec1ee40b
NODE=26.15.1; PNPM=12.26.0
miss() { echo "MISSING: $1"; exit 4; }
free() { df -g "$(dirname "$ROOT")" | awk 'NR==2 {print $4}'; }
[ ! -e "$ROOT" ] || miss "the folder exists already; it must be new"
[ "$(uname -sm)" = "Darwin arm64" ] || miss "a Mac with Apple silicon"
[ -x "$JAVA_HOME/bin/java" ] || miss "java in JAVA_HOME"
[ -d "$ANDROID_HOME/platforms" ] || miss "platforms in ANDROID_HOME"
echo "free at start: $(free) GiB, keep $KEEP"; [ "$(free)" -gt $((KEEP + 12)) ] || exit 3
echo "SDK platforms: $(ls "$ANDROID_HOME/platforms" | tr '\n' ' ') NDK: $(ls "$ANDROID_HOME/ndk" 2>/dev/null | tr '\n' ' ')"

mkdir -p "$ROOT/home" "$ROOT/tmp" "$ROOT/tools"; ROOT=$(cd "$ROOT" && pwd)
# An empty environment, so that no key, token or EXPO_/T3CODE_ value of this Mac reaches the app.
if [ -z "${CLEAN:-}" ]; then
  exec env -i CLEAN=1 LANG=en_US.UTF-8 PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$ROOT/home" TMPDIR="$ROOT/tmp" \
    /bin/bash -c "$(sed -n '/^# --- the job/,$p' "$0")" job "$ROOT" "$ANDROID_HOME" "$JAVA_HOME" "$KEEP" "$COMMIT" "$NODE" "$PNPM"
fi
# --- the job
set -euo pipefail
ROOT=$1; export ANDROID_HOME=$2 JAVA_HOME=$3; KEEP=$4 COMMIT=$5 NODE=$6 PNPM=$7
export ANDROID_SDK_ROOT=$ANDROID_HOME GRADLE_USER_HOME=$ROOT/home/.gradle
# Java on a Mac reads neither TMPDIR nor HOME.
export JAVA_TOOL_OPTIONS="-Djava.io.tmpdir=$ROOT/tmp -Duser.home=$ROOT/home" ANDROID_USER_HOME=$ROOT/home/.android
export CI=1 DO_NOT_TRACK=1 EXPO_NO_TELEMETRY=1 EXPO_NO_GIT_STATUS=1 EXPO_NO_DOTENV=1
export APP_VARIANT=production T3CODE_MOBILE_UPDATES_ENABLED=0
# The watcher stops only this job's own process group.
( while sleep 20; do
    f=$(df -g "$ROOT" | awk 'NR==2 {print $4}')
    if [ "$f" -lt "$KEEP" ]; then echo "STOP: only $f GiB free"; pkill -TERM -P $$ ; exit; fi
  done ) & WATCH=$!
finish() {
  code=$?; kill $WATCH 2>/dev/null || true
  echo "job ends: $code"
}
trap finish EXIT
step() { echo "== $(date +%H:%M:%S) $1"; }

step "Node $NODE and pnpm $PNPM, in the own folder"
cd "$ROOT/tools"
T=node-v$NODE-darwin-arm64.tar.gz
curl -fsSLO "https://nodejs.org/dist/v$NODE/$T"; curl -fsSLO "https://nodejs.org/dist/v$NODE/SHASUMS256.txt"
grep " $T\$" SHASUMS256.txt | shasum -a 256 -c -
tar xzf "$T"; rm "$T"
export PATH=$ROOT/tools/node-v$NODE-darwin-arm64/bin:$ROOT/tools/node_modules/.bin:$JAVA_HOME/bin:$PATH
npm install --silent --no-audit --no-fund --prefix "$ROOT/tools" "pnpm@$PNPM"

step "source at $COMMIT"
git init -q "$ROOT/src"; cd "$ROOT/src"
git fetch -q --depth 1 https://github.com/pingdotgg/t3code.git "$COMMIT"; git checkout -q FETCH_HEAD
[ "$(git rev-parse HEAD)" = "$COMMIT" ]

step "packages: no install script but the one that brings the Markdown view's native files"
pnpm install --frozen-lockfile --ignore-scripts --store-dir "$ROOT/store" --filter "./apps/mobile..." --filter "./scripts..." --filter .
pnpm --dir apps/mobile rebuild --store-dir "$ROOT/store" react-native-enriched-markdown esbuild

step "Android project"
cd apps/mobile
node_modules/.bin/expo prebuild --clean --no-install --platform android
grep -rn "observe\|updates" android/app/src/main/AndroidManifest.xml | cut -c1-200 || true

step "Gradle"
cd android
NODE_ENV=production ./gradlew --no-daemon :app:assembleRelease -Pkotlin.compiler.execution.strategy=in-process -PreactNativeArchitectures=arm64-v8a -Pandroid.builder.sdkDownload=false --max-workers=4 --console=plain 2>&1 | grep -vE "^> Task .*(UP-TO-DATE|NO-SOURCE|SKIPPED)$|^$" | tail -n 400
APK=$(ls app/build/outputs/apk/release/*.apk | head -1)
cp "$APK" "$ROOT/original.apk"
shasum -a 256 "$ROOT/original.apk"; unzip -l "$ROOT/original.apk" | grep -E "index.android.bundle|lib/[^/]+/libreactnative.so"
du -sh "$ROOT" | cut -f1; df -g "$ROOT" | awk 'NR==2 {print "free at end: " $4 " GiB"}'
