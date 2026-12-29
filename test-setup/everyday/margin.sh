#!/bin/bash
# ArcAngel with more of the card left free, with the model in use: margin.sh OUT [320 832 1344 320]. Gives the card back after LIMIT minutes (15).
set -e
HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; OUT=$(cd "$1" && pwd); shift; unset OAK_GGUF; F=$OUT/engine; mkdir -p "$F"; rm -f "$OUT/late"
( exec >/dev/null 2>&1; sleep $((${LIMIT:-15} * 60)); touch "$OUT/late" "$F/stop" ) & W=$!
trap 'touch "$F/stop"; pkill -P $W; kill $W 2>/dev/null' EXIT; n=0
for m in ${*:-320 832 1344 320}; do
  [ -f "$OUT/late" ] && break; n=$((n+1)); rm -f "$F/stop" "$F/logs/arcangel.log"
  OAK_MARGIN=$m node "$HERE/engine.js" "$F" --arcangel > "$OUT/$n-$m.engine.txt" 2>&1 & E=$!
  for _ in $(seq 60); do grep -q 'ready on' "$OUT/$n-$m.engine.txt" && break; kill -0 $E 2>/dev/null || { cat "$OUT/$n-$m.engine.txt"; exit 3; }; sleep 1; done
  node "$HERE/margin.js" "$OUT/$n-$m.json" "$m" || true
  curl -s http://127.0.0.1:9940/who || true; echo
  cp "$F/logs/arcangel.log" "$OUT/$n-$m.log" 2>/dev/null || true; grep -h 'hot-expert cache' "$OUT/$n-$m.log" || true
  touch "$F/stop"; wait $E || true; sleep 5
done
