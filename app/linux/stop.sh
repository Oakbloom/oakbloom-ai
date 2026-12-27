#!/bin/sh
# Oakbloom AI - stops Oakbloom Core and its engines (Linux). Your chats are kept.   stop.sh [--quiet]
ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/oakbloom"
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
stopped=0
P=$(cat "$ROOT/core.pid" 2>/dev/null)
if alive "$P" && grep -q 'core.js' "/proc/$P/cmdline" 2>/dev/null; then
  kill "$P" 2>/dev/null && stopped=1
  i=0; while alive "$P" && [ $i -lt 15 ]; do sleep 0.2; i=$((i + 1)); done   # it stops its engines first
fi
rm -f "$ROOT/core.pid"
# The engine (llama and the model processes it started, in one process group) and the voice.
for n in engine.pid listener.pid voice.pid arcangel.pid; do
  E=$(cat "$ROOT/$n" 2>/dev/null)
  if alive "$E" && grep -qE 'llama|arcangel' "/proc/$E/cmdline" 2>/dev/null; then kill -KILL -- "-$E" 2>/dev/null || kill -KILL "$E" 2>/dev/null; stopped=1; fi
  rm -f "$ROOT/$n"
done
# Whatever else was started from Oakbloom's own folder: a picture, video or sound being made, listening, CadQuery.
for d in /proc/[0-9]*; do
  a=$(tr '\0' '\n' 2>/dev/null < "$d/cmdline" | head -n 1)
  case "$a" in "$ROOT"/*) kill -KILL "${d#/proc/}" 2>/dev/null && stopped=1 ;; esac
done
rm -f "$ROOT/core.key"
pkill -f "gjs -m $ROOT/app/window.js" 2>/dev/null
if [ "$stopped" = 1 ]; then msg='Oakbloom stopped. Your chats are saved.'; else msg='Oakbloom was not running.'; fi
if [ "$1" = --quiet ] && command -v notify-send >/dev/null 2>&1; then notify-send -a 'Oakbloom AI' -i ai.oakbloom.Oakbloom 'Oakbloom AI' "$msg" 2>/dev/null; else echo "$msg"; fi
