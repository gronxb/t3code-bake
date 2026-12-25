#!/bin/sh
# Fails a build that is not Debug when its finished Info.plist permits clear text. Every build runs it.
#   sh check-https-only.sh <configuration> <Info.plist>
set -eu
[ "$1" = Debug ] && exit 0
[ -f "$2" ] || { echo "error: no Info.plist at $2" >&2; exit 1; }
if grep -q NSAppTransportSecurity "$2" 2>/dev/null || plutil -extract NSAppTransportSecurity json -o - "$2" >/dev/null 2>&1; then
  echo "error: The $1 app has NSAppTransportSecurity, only Debug may: $2" >&2
  exit 1
fi
echo "The $1 app is HTTPS only."
