#!/bin/bash
# A. Builds the PORT (B3Code, gronxb/t3code-bake) for the look comparison and the memory count #547, as ONE job on a Mac.
# arm64-v8a, debug variant (it may use http:// on the local network), the JavaScript inside as for a release.
#   build-port.sh <own new folder> <ANDROID_HOME> <JAVA_HOME 17+> <finished Hermes artifacts folder, only read> <app commit> [GiB to keep, default 130]
# Everything it writes is under <own new folder>: HOME, Cargo's downloads, Gradle and temp files too. It reads the Rust
# toolchain in ~/.rustup, the programs in ~/.cargo/bin, the SDK and the Hermes folder (its Android libraries are copied). It installs no SDK part and
# no Rust part, starts no app and no emulator, signs in nowhere. To clean up, delete that folder.
# Exit: 0 = <folder>/port.apk and <folder>/server are ready, 3 = too little space, 4 = something is missing (one line).
set -euo pipefail
ROOT=$1; SDK=$2; JAVA=$3; HERMES=$4; APP=$5; KEEP=${6:-130}
ENGINE=79cfafbf1bb1219fb3cfd0343d98954bf5f63a85 SERVER=71a0e1a2726bf29ce1bb49c0200071ecc3ed70bf NDK=28.2.13676358 NODE=26.15.1 USERHOME=$HOME
miss() { echo "MISSING: $1"; exit 4; }
free() { df -g "$(dirname "$ROOT")" | awk 'NR==2 {print $4}'; }
[ ! -e "$ROOT" ] || miss "the folder exists already; it must be new"
[ "$(uname -sm)" = "Darwin arm64" ] || miss "a Mac with Apple silicon"
[[ $APP =~ ^[0-9a-f]{40}$ ]] || miss "the app commit in full"
[ -x "$JAVA/bin/java" ] || miss "java in JAVA_HOME"
[ -d "$SDK/platforms/android-37" ] || [ -d "$SDK/platforms/android-37.0" ] || miss "SDK platform 37"
[ -d "$SDK/ndk/$NDK" ] || miss "NDK $NDK"
for l in libbakehermes libhermesvm libc++_shared; do [ -f "$HERMES/android/arm64-v8a/$l.so" ] || miss "$l.so in the Hermes folder"; done
[ -f "$HERMES/include/hermes/hermes.h" ] || miss "include/hermes/hermes.h in the Hermes folder"
[ -x "$USERHOME/.cargo/bin/cargo-ndk" ] || miss "cargo-ndk"
"$USERHOME/.cargo/bin/rustup" target list --installed | grep -q aarch64-linux-android || miss "Rust target aarch64-linux-android"
inner() { df -g / | awk 'NR==2 {print $4}'; }
echo "free at start: $(free) GiB, keep $KEEP; internal disk $(inner) GiB, keep 100"; [ "$(free)" -gt $((KEEP + 20)) ] && [ "$(inner)" -ge 100 ] || exit 3
mkdir -p "$ROOT"/{home,tmp,tools,cargo,logs}; ROOT=$(cd "$ROOT" && pwd)
# An empty environment: no key or token of this Mac reaches a build.
exec env -i LANG=en_US.UTF-8 HOME="$ROOT/home" TMPDIR="$ROOT/tmp" ROOT="$ROOT" KEEP="$KEEP" APP="$APP" ENGINE=$ENGINE SERVER=$SERVER \
  HERMES="$HERMES" NODE=$NODE ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK" ANDROID_NDK_ROOT="$SDK/ndk/$NDK" JAVA_HOME="$JAVA" \
  RUSTUP_HOME="$USERHOME/.rustup" CARGO_HOME="$ROOT/cargo" CARGO_TARGET_DIR="$ROOT/target" CARGO_INCREMENTAL=0 \
  GRADLE_USER_HOME="$ROOT/home/.gradle" ANDROID_USER_HOME="$ROOT/home/.android" \
  JAVA_TOOL_OPTIONS="-Djava.io.tmpdir=$ROOT/tmp -Duser.home=$ROOT/home" \
  CI=1 DO_NOT_TRACK=1 NX_DAEMON=false RUSTUP_AUTO_INSTALL=0 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  PATH="$ROOT/tools/node-v$NODE-darwin-arm64/bin:$JAVA/bin:$USERHOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  /bin/bash -c "$(sed -n '/^# --- the job/,$p' "$0")" job
# --- the job
set -euo pipefail
( while sleep 20; do
    f=$(df -g "$ROOT" | awk 'NR==2 {print $4}')
    i=$(df -g / | awk 'NR==2 {print $4}')
    if [ "$f" -lt "$KEEP" ] || [ "$i" -lt 100 ]; then echo "STOP: only $f GiB free, internal disk $i"; pkill -TERM -P $$; exit; fi
  done ) & WATCH=$!
trap 'code=$?; kill $WATCH 2>/dev/null || true; echo "job ends: $code"' EXIT
step() { echo "== $(date +%H:%M:%S) $1"; }
quiet() { local log=$ROOT/logs/$1.log; shift; "$@" >"$log" 2>&1 || { echo "FAILED, end of $log:"; tail -60 "$log"; exit 1; }; }
source_at() { git init -q "$1"; cd "$1"; git fetch -q --depth 1 "$2" "$3"; git checkout -q FETCH_HEAD; echo "$1 at $(git rev-parse HEAD)"; }

step "Node $NODE, in the own folder"
cd "$ROOT/tools"; T=node-v$NODE-darwin-arm64.tar.gz
curl -fsSLO "https://nodejs.org/dist/v$NODE/$T"; curl -fsSLO "https://nodejs.org/dist/v$NODE/SHASUMS256.txt"
grep " $T\$" SHASUMS256.txt | shasum -a 256 -c -; tar xzf "$T"; rm "$T"

step "engine"
source_at "$ROOT/engine" https://github.com/gronxb/bake-native.git "$ENGINE"
quiet engine-install npx --yes pnpm@10.24.0 install --frozen-lockfile --ignore-scripts --store-dir "$ROOT/store"
quiet engine-build npx --yes pnpm@10.24.0 build --parallel=2
mkdir -p "$ROOT/packs/x"
for p in core react screens cli compiler codegen bundler-vite debugger-frontend; do (cd "packages/$p" && npx --yes pnpm@10.24.0 pack --pack-destination "$ROOT/packs" >/dev/null); done
for f in "$ROOT"/packs/*.tgz; do n=$(basename "$f" .tgz); mkdir "$ROOT/packs/x/$n"; tar xzf "$f" -C "$ROOT/packs/x/$n" --strip-components=1; done

step "engine for Android: Rust, arm64-v8a only"
mkdir -p "$ROOT/hermes/android"; cp -R "$HERMES/android/arm64-v8a" "$ROOT/hermes/android/"; [ ! -d "$HERMES/android/include" ] || cp -R "$HERMES/android/include" "$ROOT/hermes/android/"; cp -R "$HERMES/include" "$ROOT/hermes/"; chmod -R u+w "$ROOT/hermes"
export BAKE_HERMES_ARTIFACTS=$ROOT/hermes
BAKE_ANDROID_ABIS=arm64-v8a quiet rust sh native/android/bakenative/build-rust.sh
step "engine for Android: package"
cd native/android
quiet gradle-engine ./gradlew --no-daemon --no-configuration-cache --console=plain -Pandroid.builder.sdkDownload=false \
  -Pbakenative.abis=arm64-v8a -Pbakenative.version=0.13.0 "-Pbakenative.maven=$ROOT/maven" :bakenative:publishReleasePublicationToBakenativeRepository
unset BAKE_HERMES_ARTIFACTS

step "app"
source_at "$ROOT/app" https://github.com/gronxb/t3code-bake.git "$APP"
quiet app-install npx --yes pnpm@12.26.0 install --frozen-lockfile --ignore-scripts --store-dir "$ROOT/store" --filter '@t3tools/mobile...'
cat >"$ROOT/swap.mjs" <<'JS'
// The packed engine packages in place of the published ones that the app's lockfile names.
import fs from 'node:fs'; import path from 'node:path';
const [store, packs] = process.argv.slice(2);
for (const d of fs.readdirSync(packs)) {
  const src = path.join(packs, d), pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const found = fs.readdirSync(store).filter((n) => n.startsWith(pkg.name.replace('/', '+') + '@'));
  for (const v of found) {
    const at = path.join(store, v, 'node_modules', pkg.name), old = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
    for (const k of ['dependencies', 'peerDependencies'])
      if (JSON.stringify(old[k]) !== JSON.stringify(pkg[k])) console.log('differs', pkg.name, k, JSON.stringify(old[k]), '->', JSON.stringify(pkg[k]));
    const own = path.join(at, 'node_modules'), kept = at + '.nm';
    if (fs.existsSync(own)) fs.renameSync(own, kept);
    fs.rmSync(at, { recursive: true }); fs.cpSync(src, at, { recursive: true });
    if (fs.existsSync(kept)) fs.renameSync(kept, own);
  }
  console.log(found.length ? 'swapped' : 'NOT IN THE APP', pkg.name, pkg.version);
}
JS
node "$ROOT/swap.mjs" node_modules/.pnpm "$ROOT/packs/x"
cd apps/mobile
quiet highlights env ANDROID_NDK_HOME="$ANDROID_NDK_ROOT" node scripts/build-highlights.mts android
quiet bundle node node_modules/bake-native/dist/bake.js build --target android
cd android
quiet gradle-app ./gradlew --no-daemon --console=plain -Pandroid.builder.sdkDownload=false "-Pbakenative.maven=$ROOT/maven" -Pbakenative.abis=arm64-v8a :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk "$ROOT/port.apk"

step "test server with made-up data"
source_at "$ROOT/server" https://github.com/gronxb/bake-native.git "$SERVER"
quiet server-install npx --yes pnpm@10.24.0 install --frozen-lockfile --ignore-scripts --store-dir "$ROOT/store" --filter @bake-native/example-t3-client
(cd examples/t3-client && quiet server-source node scripts/fetch-source.ts)

step "ready"
"$(ls -d "$ANDROID_HOME"/build-tools/*/ | tail -1)aapt2" dump badging "$ROOT/port.apk" | grep -E "^package|^application-label:|native-code"
shasum -a 256 "$ROOT/port.apk"; du -sh "$ROOT" | cut -f1; df -g "$ROOT" | awk 'NR==2 {print "free at end: " $4 " GiB"}'
