#!/bin/sh
# Oakbloom AI - uninstaller for Linux (2.75). Like uninstall.ps1 on Windows: a window (zenity, part of GNOME)
# with one tick box per item. Nothing is ticked by default: only the app itself, its Node.js, its tools, the logs
# and the app-grid entry go unless more is ticked. Your workspace folder and Parts folder (in Documents) are never removed.
#   uninstall.sh [--yes] [--console]   (--yes: no questions, the defaults; --console: asked in the terminal)
ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/oakbloom"
APP_ID="ai.oakbloom.Oakbloom"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps/$APP_ID.svg"
HF="$HOME/.cache/huggingface/hub"              # where the engine keeps them (lib/modelhome.js)
PICS="$ROOT/pictures/models"; VOICE="$ROOT/speech/models"; MUSIC="$ROOT/music/models"
NODE="$ROOT/node/bin/node"
LOG="${TMPDIR:-/tmp}/oakbloom-uninstall.log"
YES=0; [ "${1:-}" = --yes ] && YES=1
GUI=0; [ "$YES" = 0 ] && [ "${1:-}" != --console ] && command -v zenity >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && GUI=1

say() { echo "$1" >> "$LOG"; [ "$GUI" = 1 ] || echo "$1"; }
size() { du -shc "$@" 2>/dev/null | tail -1 | awk '{print $1}' | sed 's/K$/ KB/; s/M$/ MB/; s/G$/ GB/; s/T$/ TB/'; }
: > "$LOG"; say "Oakbloom AI uninstall, $(date)"

[ -d "$ROOT" ] || { [ "$GUI" = 1 ] && zenity --info --title='Uninstall Oakbloom AI' --text='Oakbloom AI is not installed.' 2>/dev/null; echo 'Oakbloom AI is not installed.'; exit 0; }

# What Oakbloom itself installed (installed.json, written by the Core): only that is offered.
by() { [ -x "$NODE" ] && "$NODE" -e "try{const d=require('$ROOT/installed.json');process.stdout.write((d.items['$1']||{}).by||'')}catch{}" 2>/dev/null; }
models() { [ -x "$NODE" ] && "$NODE" -e "try{for(const m of require('$ROOT/installed.json').models||[])console.log(m.split(':')[0])}catch{}" 2>/dev/null; }
# 2.163: the folder "Oakbloom Models" on another disk, when the user chose one in Setup: everything in it is Oakbloom's.
MF=$([ -x "$NODE" ] && "$NODE" -e "try{const p=require('$ROOT/data/settings.json').modelsFolder;if(/^\/.*\/oakbloom models\$/i.test(p))process.stdout.write(p)}catch{}" 2>/dev/null)
if [ -n "$MF" ]; then
  HF="$MF/chat"; PICS="$MF/pictures"; VOICE="$MF/speech"; MUSIC="$MF/music"
  models() { for d in "$HF"/models--*; do [ -d "$d" ] && echo "${d##*/models--}" | sed 's#--#/#'; done; }
fi

ITEMS=""   # key|label (lines), all unticked
add() { ITEMS="$ITEMS$1|$2
"; }
[ -d "$ROOT/data" ] && add data "Your chats, memory and settings ($(size "$ROOT/data"))"
# The folders of the models Oakbloom downloaded (a function: the home folder's name may hold a space).
each_model() { models | sort -u | while read -r m; do d="$HF/models--$(echo "$m" | sed 's#/#--#g')"; [ -d "$d" ] && "$@" "$d"; done; }
if [ -n "$(each_model echo)" ]; then
  KB=$(each_model du -sk | awk '{ s += $1 } END { print s + 0 }')
  add models "The models Oakbloom downloaded ($(awk "BEGIN { printf \"%.1f\", $KB / 1048576 }") GB, in $HF)"
fi
[ -d "$PICS" ] && add pictures "The picture and video models ($(size "$PICS"))"
[ -d "$VOICE" ] && add speech "The voice for sound files, Chatterbox ($(size "$VOICE"))"
[ -d "$MUSIC" ] && add music "The music models, ACE-Step and MiniMax ($(size "$MUSIC"))"
[ "$(by engine)" = oakbloom ] && [ -e "$HOME/.local/bin/llama" ] && add engine 'The engine (llama in ~/.local/bin, from llama.app)'
command -v podman >/dev/null 2>&1 && podman container exists oakbloom-workspace 2>/dev/null && add workspace 'The Full workspace container (your files in the workspace folder stay)'

CHOSEN=""
if [ "$GUI" = 1 ]; then
  set --
  OLDIFS=$IFS; IFS='
'
  for line in $ITEMS; do [ -n "$line" ] && set -- "$@" FALSE "${line%%|*}" "${line#*|}"; done
  IFS=$OLDIFS
  CHOSEN=$(zenity --list --checklist --title='Uninstall Oakbloom AI' --width=640 --height=420 \
    --text='Oakbloom AI, its Node.js, its tools, its logs and its app-grid entry will be removed. Tick what else should go:' \
    --column='Remove' --column='key' --column='What' --hide-column=2 --print-column=2 --separator=' ' --ok-label='Uninstall' --cancel-label='Cancel' \
    "$@" 2>/dev/null) || { echo 'Cancelled.'; exit 0; }
elif [ "$YES" = 0 ]; then
  printf 'Oakbloom AI, its Node.js, its tools, its logs and its app-grid entry will be removed.\n'
  printf 'Continue? [y/N] '; read -r a; case "$a" in y|Y|yes) ;; *) echo 'Cancelled.'; exit 0 ;; esac
  OLDIFS=$IFS; IFS='
'
  for line in $ITEMS; do
    [ -n "$line" ] || continue
    printf 'Also remove %s? [y/N] ' "${line#*|}"; read -r a </dev/tty
    case "$a" in y|Y|yes) CHOSEN="$CHOSEN ${line%%|*}" ;; esac
  done
  IFS=$OLDIFS
fi
has() { case " $CHOSEN " in *" $1 "*) return 0 ;; esac; return 1; }

# Intel's packages for ArcAngel (2.170) belong to the system and stay; it is said how to remove them.
INTEL=0; grep -A1 '"intel-packages"' "$ROOT/installed.json" 2>/dev/null | grep -q '"by": "oakbloom"' && INTEL=1
# Stop it first (the Core, the engines and the window).
sh "$ROOT/app/stop.sh" >/dev/null 2>&1 || true
if has workspace; then podman rm -f oakbloom-workspace >/dev/null 2>&1; podman rmi -f localhost/oakbloom-workspace:2 localhost/oakbloom-workspace:1 >/dev/null 2>&1; say 'Removed the Full workspace container.'; fi
if has models; then each_model rm -rf; rm -rf "${ROOT:?}/data/drafters"; [ -n "$MF" ] && rm -rf "$MF/guess-ahead" "$MF/chat"; say 'Removed the models.'; fi
if has engine; then rm -f "$HOME/.local/bin/llama"; rm -rf "$HOME/.llama-app"; say 'Removed the engine.'; fi
if [ -n "$MF" ] && [ -d "$MF" ]; then
  has pictures && rm -rf "$MF/pictures"
  has speech && rm -rf "$MF/speech"
  has music && rm -rf "$MF/music"
  has data && rm -rf "$MF/listening"                 # listening goes with your chats and settings, as in the standard folder
  rmdir "$MF" 2>/dev/null
fi
rm -f "$APPS/$APP_ID.desktop" "$ICON"
grep -q "Oakbloom AI in the terminal" "$HOME/.local/bin/oakbloom" 2>/dev/null && rm -f "$HOME/.local/bin/oakbloom"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$APPS" 2>/dev/null
# Everything in Oakbloom's folder goes, but what was offered above and not ticked. Kept chats keep the record of what
# Oakbloom installed too, so that a later uninstall can still offer it.
KEEP=" "
has data || KEEP="$KEEP""data installed.json "
[ -d "$ROOT/pictures/models" ] && ! has pictures && KEEP="$KEEP""pictures "
[ -d "$ROOT/speech/models" ] && ! has speech && KEEP="$KEEP""speech "
[ -d "$ROOT/music/models" ] && ! has music && KEEP="$KEEP""music "
for f in "$ROOT"/* "$ROOT"/.[!.]*; do
  case "$KEEP" in *" ${f##*/} "*) ;; *) rm -rf "$f" ;; esac
done
rmdir "$ROOT" 2>/dev/null
if has pictures; then say 'Removed the picture and video models.'; fi
if has speech; then say 'Removed the voice for sound files.'; fi
if has music; then say 'Removed the music models.'; fi
if has data; then say 'Removed Oakbloom and your chats.'; else say "Removed Oakbloom. Your chats are kept in $ROOT/data."; fi
case "$KEEP" in *" pictures "*|*" speech "*|*" music "*) say "The picture, voice and music models you did not tick are kept in $ROOT." ;; esac
if [ -n "$MF" ] && [ -d "$MF" ]; then say "The models you did not tick are kept in $MF."; fi
say 'Your Oakbloom folder in Documents was not touched.'
if [ "$INTEL" = 1 ]; then say "Intel's packages for ArcAngel stay, other programs may use them. To remove them: sudo dnf remove 'intel-oneapi-*'"; fi
if [ "$GUI" = 1 ]; then zenity --info --title='Oakbloom AI' --no-wrap --text="$(tail -n +2 "$LOG")" 2>/dev/null; fi
exit 0
