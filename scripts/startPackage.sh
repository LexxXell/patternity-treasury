#!/usr/bin/env bash
# Starts a Linux package and waits for its window. A process that only keeps running proves
# nothing: the message about a crash at the start also waits for the user.
#
# Usage: scripts/startPackage.sh <AppImage>
set -euo pipefail

app=$(realpath "$1")
port=${PORT:-9377}
work=$(mktemp -d)
"$app" --ozone-platform=headless --remote-debugging-port="$port" --user-data-dir="$work/profile" > "$work/app.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf "$work"' EXIT

for attempt in $(seq 30); do
  sleep 1

  if grep -q 'JavaScript error' "$work/app.log"; then
    break
  fi

  if curl -s "http://127.0.0.1:$port/json" | grep -q '"url": "app://treasury/' && grep -q 'running on native dpp' "$work/app.log"; then
    echo "SUCCESS: opened after $attempt s"
    exit 0
  fi
done

cat "$work/app.log"
echo 'FAIL: the packaged application did not open its window'
exit 1
