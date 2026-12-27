#!/bin/bash
# B. LOOKS AND BEHAVIOUR ONLY, nothing is timed: the port is a debug build, the original a release build.
# One lease of an Android 34 emulator on this mini; both apps, the same screens, one after the other.
#   compare.sh <folder of build-port.sh> <original.apk> <own new folder on the SSD> <ANDROID_HOME>
# Installs only the two apps and takes both off again. Signs in nowhere. The server is our own with made-up data, on
# 127.0.0.1:4983. Writes only under <own new folder>. Gives the lease back on every way out, also after a failure.
# Screens, light and dark: start, pairing, thread list, menu of a row, search, thread, composer (empty, two lines), menu
# of a thread, Usage, review changes, failed thread, approval, new thread, Settings and six of its pages. Then the first
# twelve once more at tablet size in landscape.
# Exit: 0 = done (missed steps are named), 2 = no lease, 4 = something is missing, 6 = SETUP (server or network),
# 7 = the first three steps do not all work on both apps, or the first five of the others all fail on one.
set -euo pipefail
B=$1; ORIG=$2; OUT=$3; SDK=$4; PORT=4983; MAX=2700
export ADB=$SDK/platform-tools/adb
miss() { echo "MISSING: $1"; exit 4; }
[ -f "$B/port.apk" ] || miss "port.apk"; [ -d "$B/server/examples/t3-client/vendor/t3code" ] || miss "the server"
[ "$(shasum -a 256 "$ORIG" | cut -d' ' -f1)" = bcfbc652d00e5977df104409250d272f5c9beac109af8f94c0f54d45d1b2931e ] || miss "the original's APK as built"
[ ! -e "$OUT" ] || miss "the folder exists already; it must be new"
NODE=$(ls "$B"/tools/node-v*/bin/node); HERE=$(cd "$(dirname "$0")" && pwd); [ -f "$HERE/compare.mjs" ] || miss "compare.mjs beside this file"
lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && miss "port $PORT is taken"
mkdir -p "$OUT/tmp"; export TMPDIR=$OUT/tmp
unset SIMLOCK_URL SIMLOCK_TOKEN ANDROID_SERIAL ADB_SERVER_SOCKET ANDROID_ADB_SERVER_PORT || true
ID= SERVER= WATCH= STEPS=
finish() {
  code=$?; trap - EXIT INT TERM; set +e
  [ -n "$STEPS" ] && kill "$STEPS" 2>/dev/null
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null
  if [ -n "$ID" ]; then
    "$ADB" -s "$ANDROID_SERIAL" shell 'wm size reset; wm density reset; cmd uimode night no; settings put system user_rotation 0' >/dev/null 2>&1
    for p in com.t3tools.t3code.preview dev.bakenative.threaddesk; do "$ADB" -s "$ANDROID_SERIAL" uninstall $p >/dev/null 2>&1; done
    simlock release "$ID" & r=$!; ( sleep 60; kill $r 2>/dev/null ) & k=$!
    if wait $r; then echo "lease given back"; else echo "RELEASE FAILED, by hand: simlock release $ID"; fi; kill $k 2>/dev/null
  fi
  [ -n "$WATCH" ] && kill "$WATCH" 2>/dev/null
  echo "$(date '+%H:%M:%S') job ends: $code"; exit $code
}
trap finish EXIT; trap 'exit 143' INT TERM
( sleep $MAX; echo "TIME LIMIT of $MAX s"; kill -TERM $$ ) & WATCH=$!
echo "$(date '+%H:%M:%S') load $(sysctl -n vm.loadavg)"

# The server first: without it no lease is taken.
(cd "$B/server/examples/t3-client" && exec "$NODE" test-server/server.ts $PORT 127.0.0.1) >"$OUT/server.log" 2>&1 & SERVER=$!
for _ in $(seq 40); do grep -q "^Pair with" "$OUT/server.log" && break; sleep 0.5; done
grep -q "^Pair with" "$OUT/server.log" || { echo "SETUP: the server does not start"; tail -15 "$OUT/server.log"; exit 6; }
curl -fsS "http://127.0.0.1:$PORT/test/ask?id=login&kind=command" >/dev/null || { echo "SETUP: the server does not answer"; exit 6; }

simlock lease --platform android --os 34 --image-tag google_apis --detach --ttl 50m --timeout 8m --agent-id aa4b --label t3-look >"$OUT/lease.json" 2>"$OUT/lease.err" || { tail -5 "$OUT/lease.err"; exit 2; }
ID=$(tail -1 "$OUT/lease.json" | "$NODE" -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).lease.id')
eval "$(tail -1 "$OUT/lease.json" | "$NODE" -e 'const e=JSON.parse(require("fs").readFileSync(0,"utf8")).environment;for(const [k,v] of Object.entries(e))if(/^[A-Z_]+$/.test(k))console.log(`export ${k}=${JSON.stringify(String(v)).replaceAll("$","\\$").replaceAll("`","\\`")}`)')"
export ADB_SERVER_SOCKET=tcp:127.0.0.1:$ANDROID_ADB_SERVER_PORT
a() { "$ADB" -s "$ANDROID_SERIAL" "$@"; }
echo "lease $ID, Android $(a shell getprop ro.build.version.release), $(a shell wm size), $(a shell wm density)"
AT=10.0.2.2:$PORT
if ! a shell "printf 'GET / HTTP/1.0\r\n\r\n' | nc -w 4 10.0.2.2 $PORT" 2>/dev/null | grep -q HTTP; then
  a reverse tcp:$PORT tcp:$PORT; AT=127.0.0.1:$PORT
  a shell "printf 'GET / HTTP/1.0\r\n\r\n' | nc -w 4 127.0.0.1 $PORT" 2>/dev/null | grep -q HTTP || { echo "SETUP: the emulator does not reach the server"; exit 6; }
fi
echo "server reached at $AT"
a install -r -g "$ORIG" | tail -1; a install -r -g "$B/port.apk" | tail -1
# In the background, so that a stop signal is heard at once.
steps() { "$NODE" "$HERE/compare.mjs" "$OUT/pictures" $1 $AT $2 & STEPS=$!; code=0; wait $STEPS || code=$?; STEPS=; return $code; }
for part in first rest; do for w in orig port; do
  code=0; steps $w $part || code=$?
  [ $code != 7 ] || { echo "STOP: $w, $part"; exit 7; }
  [ $code = 0 ] || { echo "$w, $part ended early: $code"; [ $part = rest ] || exit 7; }
done; done
DP=$(a shell wm density | sed -n 's/.*: \([0-9]*\).*/\1/p' | tail -1 | awk '{print $1/160}') "$NODE" "$HERE/compare.mjs" "$OUT/pictures" table | tee "$OUT/table.txt"
F=$(command -v ffmpeg || ls /opt/homebrew/bin/ffmpeg 2>/dev/null || true)
if [ -n "$F" ]; then for o in "$OUT"/pictures/*-orig.png; do p=${o%-orig.png}-port.png; [ -f "$p" ] && "$F" -y -loglevel error -i "$o" -i "$p" -filter_complex '[0]pad=iw+24:ih:0:0:0xff00ff[a];[a][1]hstack=inputs=2,scale=iw/2:-1' "${o%-orig.png}-PAIR.jpg" </dev/null; done; fi
ls "$OUT/pictures" | wc -l
