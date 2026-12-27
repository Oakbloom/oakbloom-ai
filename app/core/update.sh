#!/bin/sh
# Oakbloom AI - the updater on Linux (2.75), the same steps as update.ps1 on Windows. The Core checked and unpacked
# the new version into update/staged and starts this script (a copy outside the app folder), then this script:
# stops the Core, keeps the current app folder as app.previous, puts the new files in place and starts Oakbloom
# again. If the new version does not start, the old one is put back and started. update/result.json tells the
# next Core how it went (shown once).   update.sh VERSION FROM COREPID ROOT
VERSION="$1"; FROM="$2"; CORE_PID="$3"; ROOT="$4"; PORT="${5:-3090}"
UPD="$ROOT/update"; APP="$ROOT/app"; PREV="$ROOT/app.previous"; STAGED="$UPD/staged"
LOG="$UPD/progress.txt"; RESULT="$UPD/result.json"
exec >>"$UPD/update.log" 2>&1

say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$1" >> "$LOG"; }
json() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
result() { printf '{ "ok": %s, "version": "%s", "from": "%s", "message": "%s", "at": "%s" }\n' "$1" "$VERSION" "$FROM" "$(json "$2")" "$(date -Iseconds)" > "$RESULT"; }
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
start_oakbloom() { timeout 180 sh "$APP/start.sh" --quiet --no-window --no-dialog --port "$PORT"; }
stop_core() {
  for p in "$CORE_PID" "$(cat "$ROOT/core.pid" 2>/dev/null)"; do
    if alive "$p" && grep -q 'core.js' "/proc/$p/cmdline" 2>/dev/null; then
      kill "$p" 2>/dev/null; i=0; while alive "$p" && [ $i -lt 30 ]; do sleep 0.5; i=$((i + 1)); done
    fi
  done
  for n in engine.pid listener.pid voice.pid arcangel.pid; do
    E=$(cat "$ROOT/$n" 2>/dev/null)
    if alive "$E" && grep -qE 'llama|arcangel' "/proc/$E/cmdline" 2>/dev/null; then kill -KILL -- "-$E" 2>/dev/null || kill -KILL "$E" 2>/dev/null; fi
  done
  sleep 1
  if alive "$CORE_PID" && grep -q 'core.js' "/proc/$CORE_PID/cmdline" 2>/dev/null; then say 'Oakbloom did not stop, so nothing was changed.'; result false 'Oakbloom did not stop, so nothing was changed.'; exit 1; fi
}

# The window holds the old key: --reload asks the new Core for a fresh page.
window() {
  [ ! -f "$ROOT/terminal-only" ] || return 0            # 2.175: only the terminal part is installed
  command -v gjs >/dev/null 2>&1 && [ -f "$APP/window.js" ] || return 0
  if [ "$1" = restart ]; then
    pkill -f "gjs -m $APP/window.js" 2>/dev/null && { i=0; while pgrep -f "gjs -m $APP/window.js" >/dev/null 2>&1 && [ $i -lt 25 ]; do sleep 0.2; i=$((i + 1)); done; }
    pkill -KILL -f "gjs -m $APP/window.js" 2>/dev/null
  fi
  setsid gjs -m "$APP/window.js" --port "$PORT" --reload >>"$ROOT/logs/window.log" 2>&1 </dev/null &
}

say "Updating Oakbloom $FROM to $VERSION"
[ -f "$STAGED/core.js" ] || { result false 'The checked update files are missing. Pick the zip file again.'; exit 1; }
say 'Stopping Oakbloom'
stop_core
say 'Keeping the current version as app.previous'
rm -rf "$PREV"
mv "$APP" "$PREV" || { say 'Could not move the app folder; starting the current version again'; result false 'The app folder could not be moved, so nothing was changed.'; start_oakbloom; exit 1; }
say 'Putting the new files in place'
mkdir -p "$APP" && cp -R "$STAGED/." "$APP/" && chmod 755 "$APP"/*.sh 2>/dev/null
say "Starting Oakbloom $VERSION"
if start_oakbloom; then
  rm -rf "$STAGED" "$UPD/staged.json"
  result true "Updated to Oakbloom $VERSION."
  say 'Done'
  # 2.111: the open window is still the old version's program: it is closed (it keeps its size) and the new one opens.
  window restart
  exit 0
fi
WHY=$(grep -m1 -E '^\s*\w*(Error|Exception)\b.*:' "$ROOT/logs/core.err.log" 2>/dev/null || head -n1 "$ROOT/logs/core.err.log" 2>/dev/null)
say "Oakbloom $VERSION did not start; going back to $FROM"
stop_core
rm -rf "$APP"
mv "$PREV" "$APP" || { result false "Could not put Oakbloom $FROM back. Its files are in $PREV."; exit 1; }
rm -rf "$STAGED" "$UPD/staged.json"
start_oakbloom
result false "Oakbloom $VERSION did not start${WHY:+ ($WHY)}, so Oakbloom $FROM was put back."
window reload
say 'Done (went back)'
exit 1
