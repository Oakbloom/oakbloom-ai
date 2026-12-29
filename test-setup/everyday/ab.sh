#!/bin/bash
# Two sizes of the same model, one after the other on the card: ab.sh OUT NEW-00001-of-00002.gguf [old new]
# Only the weights differ: the same app, the same questions, the same settings. Ends when the owner loads a model.
set -e
HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; OUT=$(cd "$1" && pwd); NEW=$2; shift 2; ORDER=${*:-old new}
JOBS=${JOBS:-budget,translate,tables,fix-tests}
mkdir -p "$OUT/engine"; rm -f "$OUT/late"
# The card is given back after LIMIT minutes, whatever is still running.
( exec >/dev/null 2>&1; sleep $((${LIMIT:-40} * 60 - ${LESS:-0})); touch "$OUT/late" "$OUT/engine/stop" ) & W=$!
trap 'touch "$OUT/engine/stop"; pkill -P $W; kill $W 2>/dev/null' EXIT; n=0
# An engine that ended by itself ends the round: nothing else is loaded after it.
gone() { [ -f "$OUT/late" ] || kill -0 $E 2>/dev/null || { echo 'the engine ended by itself, so the round ends here:'; tail -5 "$R/engine.txt"; exit 3; }; }
for which in $ORDER; do
  [ -f "$OUT/late" ] && break; n=$((n+1)); R=$OUT/$n-$which; [ -f "$R/done" ] && continue
  rm -rf "$R"; mkdir -p "$R" "$OUT/engine"; rm -f "$OUT/engine/calls.jsonl" "$OUT/engine/stop"
  # With JOBS2, two packs of questions (SET) and jobs take turns: rounds 1 and 2 the first, 3 and 4 the second, and so on.
  export PACK=1; TODO=$JOBS; if [ -n "$JOBS2" ] && [ $(((n - 1) / 2 % 2)) = 1 ]; then PACK=2; TODO=$JOBS2; fi
  if [ $which = new ]; then export OAK_GGUF=$NEW; else unset OAK_GGUF; fi
  node "$HERE/engine.js" "$OUT/engine" --arcangel > "$R/engine.txt" 2>&1 & E=$!
  for _ in $(seq 60); do grep -q 'ready on' "$R/engine.txt" && break; kill -0 $E 2>/dev/null || { cat "$R/engine.txt"; exit 3; }; sleep 1; done
  echo "== $n $which"
  node "$HERE/questions.js" "$R/questions.jsonl" "${TIMES:-1}" || true
  gone
  wc -l < "$OUT/engine/calls.jsonl" > "$R/before-jobs"
  "$HERE/start.sh" "$R/jobs" --only "$TODO" --where window,pc || true
  gone
  curl -s http://127.0.0.1:9940/who 2>/dev/null > "$R/who.json" || true; cp "$OUT/engine/calls.jsonl" "$R/"; cp "$OUT/engine/logs/arcangel.log" "$R/" 2>/dev/null || true
  touch "$OUT/engine/stop"; wait $E || true; rm -f "$OUT/engine/logs/arcangel.log"; [ -f "$OUT/late" ] && { echo "stopped after the time limit"; break; }; touch "$R/done"; sleep 5
done
node "$HERE/ab.js" "$OUT"
