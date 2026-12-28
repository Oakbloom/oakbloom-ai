#!/bin/sh
# Oakbloom AI - launcher for Linux (Fedora Workstation, GNOME), 2.75. The same job as start.ps1 on Windows:
# First run (from the unpacked oakbloom-<version> folder): downloads the official Node.js once (checked against
# nodejs.org's SHA-256 list), installs Oakbloom into ~/.local/share/oakbloom and adds "Oakbloom AI" to the
# GNOME app grid. Every run: starts Oakbloom Core (127.0.0.1 only, per-launch key) if needed and opens the window.
# No root rights; nothing outside ~/.local/share/oakbloom, the app-grid entry and its icon is changed.
#   start.sh [--quiet] [--no-window] [--no-dialog] [--port N] [--terminal]
# --terminal (2.175, "Oakbloom Code"): only the "oakbloom" command: no window, no app-grid entry, no workspaces. The file
# terminal-only in Oakbloom's folder remembers it; "oakbloom window" adds the rest later.
set -eu
umask 077                                   # the key file and the logs are this user's only

PORT="${OAK_PORT:-3090}"; QUIET=0; NOWINDOW=0; NODIALOG=0; TERMINAL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --quiet) QUIET=1 ;;
    --no-window) NOWINDOW=1 ;;
    --no-dialog) NODIALOG=1 ;;                # the updater: a box waiting for OK would hold up going back
    --terminal) TERMINAL=1; NODIALOG=1 ;;
    --port) PORT="$2"; shift ;;
  esac
  shift
done

ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/oakbloom"
NODE_DIR="$ROOT/node"; APP_DIR="$ROOT/app"; DATA_DIR="$ROOT/data"; LOG_DIR="$ROOT/logs"
PID_FILE="$ROOT/core.pid"; KEY_FILE="$ROOT/core.key"
URL="http://127.0.0.1:$PORT/"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
APP_ID="ai.oakbloom.Oakbloom"

step() { [ "$QUIET" = 1 ] || printf '\n\033[32m==> %s\033[0m\n' "$1"; }
info() { [ "$QUIET" = 1 ] || printf '    %s\n' "$1"; }
fail() {
  msg="$1"
  if [ "$QUIET" = 1 ] && [ "$NODIALOG" = 0 ] && command -v zenity >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    zenity --error --title="Oakbloom AI" --no-wrap --text="$msg\n\nLogs: $LOG_DIR" 2>/dev/null || true
  else
    printf '\n    \033[31mx %s\033[0m\n' "$msg" >&2
  fi
  exit 1
}
core_answers() { curl -s -o /dev/null --max-time 2 -w '%{http_code}' "$URL" 2>/dev/null | grep -q '^200$'; }
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }

HERE="$(cd "$(dirname "$0")" && pwd -P)"
mkdir -p "$ROOT" "$NODE_DIR" "$APP_DIR" "$DATA_DIR" "$LOG_DIR"
INSTALLED=0; [ "$HERE" = "$(cd "$APP_DIR" && pwd -P)" ] && INSTALLED=1

# Only the terminal part? Asked for at a new install; an Oakbloom that already has its window keeps it.
ONLY="$ROOT/terminal-only"
if [ "$INSTALLED" = 0 ]; then
  if [ "$TERMINAL" = 0 ]; then rm -f "$ONLY"; elif [ ! -f "$APPS/$APP_ID.desktop" ]; then : > "$ONLY"; fi
fi
if [ -f "$ONLY" ] || [ "$TERMINAL" = 1 ]; then NOWINDOW=1; fi

window_parts_ok() {
  # True when gjs can load GTK 4, libadwaita and WebKitGTK 6 (webkitgtk6.0 may be missing on a fresh Fedora).
  gjs -c "imports.gi.versions.Gtk='4.0'; imports.gi.versions.Adw='1'; imports.gi.versions.WebKit='6.0'; imports.gi.Adw; imports.gi.WebKit;" >/dev/null 2>&1
}

open_window() {
  # The Oakbloom window: GNOME's own toolkit (GTK 4 + libadwaita) with WebKitGTK, through gjs, which Fedora
  # Workstation has. It reads the key itself from core.key, so the key never shows in the process list.
  OK=0; command -v gjs >/dev/null 2>&1 && [ -f "$APP_DIR/window.js" ] && OK=1
  [ "$OK" = 1 ] && ! window_parts_ok && OK=2
  if [ "$OK" = 2 ]; then
    # gjs is there but GNOME's web view or libadwaita is not: say the one line that adds them, then use the browser.
    if command -v zenity >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      zenity --info --title="Oakbloom AI" --no-wrap --text="The Oakbloom window needs GNOME's web view. Add it once in a terminal with:\n\nsudo dnf install webkitgtk6.0 libadwaita\n\nUntil then Oakbloom opens in your browser." 2>/dev/null &
    else
      echo 'The Oakbloom window needs GNOME'"'"'s web view: sudo dnf install webkitgtk6.0 libadwaita (opening in the browser for now).' >&2
    fi
  fi
  if [ "$OK" = 1 ]; then
    setsid gjs -m "$APP_DIR/window.js" --port "$PORT" >>"$LOG_DIR/window.log" 2>&1 </dev/null &
  else
    # Without gjs: the default browser (the key in the address is removed by the page at once).
    xdg-open "$URL#k=$(cat "$KEY_FILE")" >/dev/null 2>&1 &
  fi
}

# --- Already running? Then just open the window (or bring it to the front). --------------------------
if [ "$INSTALLED" = 1 ] && [ -f "$PID_FILE" ] && [ -f "$KEY_FILE" ] && alive "$(cat "$PID_FILE")" && core_answers; then
  [ "$NOWINDOW" = 1 ] || open_window
  exit 0
fi

# --- Node.js (the official build from nodejs.org, checked against its SHA-256 list) ---------------------
NODE="$NODE_DIR/bin/node"
if [ ! -x "$NODE" ]; then
  step 'Downloading Node.js (official build, one time only)'
  case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) fail "No Node.js build for $(uname -m)." ;; esac
  command -v curl >/dev/null 2>&1 || fail 'curl is needed (sudo dnf install curl).'
  VER=$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | tr '{' '\n' | grep "\"linux-$ARCH\"" | grep -v '"lts":false' | head -1 | sed 's/.*"version":"\([^"]*\)".*/\1/')
  [ -n "$VER" ] || fail 'Could not find a Node.js LTS release for Linux.'
  NAME="node-$VER-linux-$ARCH.tar.xz"
  TMP=$(mktemp -d)
  curl -fL --retry 3 -o "$TMP/$NAME" "https://nodejs.org/dist/$VER/$NAME" || fail 'Node.js download failed.'
  curl -fsSL "https://nodejs.org/dist/$VER/SHASUMS256.txt" | grep " $NAME\$" > "$TMP/sum" || fail 'Could not get the Node.js checksum list.'
  (cd "$TMP" && sha256sum -c sum >/dev/null 2>&1) || fail "Node.js checksum does not match ($NAME)."
  info "Checksum OK for $NAME"
  rm -rf "$NODE_DIR.tmp"; mkdir -p "$NODE_DIR.tmp"
  tar -xJf "$TMP/$NAME" -C "$NODE_DIR.tmp" --strip-components=1 || fail 'Could not unpack Node.js.'
  rm -rf "$NODE_DIR"; mv "$NODE_DIR.tmp" "$NODE_DIR"; rm -rf "$TMP"
fi
# 2.174: Node.js 26 needs libatomic, which a small Fedora (no desktop) lacks: say the line that adds it.
if ! NODE_SAYS=$("$NODE" --version 2>&1); then
  case "$NODE_SAYS" in *libatomic*) fail 'Node.js needs a small system library that is missing here. Add it with: sudo dnf install libatomic' ;; *) fail "Node.js does not run here: $NODE_SAYS" ;; esac
fi
step 'Node.js'
info "$NODE ($("$NODE" --version))"

# --- Install or update Oakbloom's files (when run from the unpacked folder) -----------------------------
if [ "$INSTALLED" = 0 ]; then
  step 'Installing Oakbloom'
  [ -f "$HERE/../core/core.js" ] || fail "This script belongs in the linux folder of the unpacked oakbloom-<version> folder."
  rm -rf "$APP_DIR"; mkdir -p "$APP_DIR"                # drop the files of the older version (nothing of yours is kept there)
  cp -R "$HERE/../core/." "$APP_DIR/"
  cp "$HERE/start.sh" "$HERE/stop.sh" "$HERE/uninstall.sh" "$HERE/window.js" "$HERE/pane.js" "$HERE/$APP_ID.svg" "$APP_DIR/"
  chmod 755 "$APP_DIR/start.sh" "$APP_DIR/stop.sh" "$APP_DIR/uninstall.sh" "$APP_DIR/update.sh" 2>/dev/null || true
  VER=$(sed -n "s/^const VERSION = '\([^']*\)';$/\1/p" "$APP_DIR/core.js")
  info "Installed Oakbloom $VER in $APP_DIR"
fi
# The app-grid entry and its icon (refreshed every start, so they always point at this install).
if [ ! -f "$ONLY" ]; then
mkdir -p "$APPS" "$ICONS"
cp "$APP_DIR/$APP_ID.svg" "$ICONS/$APP_ID.svg" 2>/dev/null || true
cat > "$APPS/$APP_ID.desktop.tmp" <<EOF
[Desktop Entry]
Type=Application
Name=Oakbloom AI
GenericName=Local AI assistant
Comment=Chat with an AI model that runs on this computer
Exec=sh "$APP_DIR/start.sh" --quiet
Icon=$APP_ID
Terminal=false
Categories=Utility;Development;
Keywords=AI;chat;LLM;assistant;local;
StartupNotify=true
StartupWMClass=$APP_ID
Actions=stop;uninstall;

[Desktop Action stop]
Name=Stop Oakbloom AI
Exec=sh "$APP_DIR/stop.sh" --quiet

[Desktop Action uninstall]
Name=Uninstall Oakbloom AI
Exec=sh "$APP_DIR/uninstall.sh"
EOF
mv "$APPS/$APP_ID.desktop.tmp" "$APPS/$APP_ID.desktop"
chmod 644 "$APPS/$APP_ID.desktop" "$ICONS/$APP_ID.svg" 2>/dev/null || true
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$APPS" 2>/dev/null || true
fi
# The "oakbloom" command for the terminal (2.174). A program of that name that is not Oakbloom's stays as it is.
CMD="$HOME/.local/bin/oakbloom"
if [ -f "$APP_DIR/terminal.js" ] && { [ ! -e "$CMD" ] || grep -q 'Oakbloom AI in the terminal' "$CMD" 2>/dev/null; }; then
  mkdir -p "$HOME/.local/bin"
  # stop, uninstall and window end or replace what runs from Oakbloom's folder, so they are not run from there.
  { printf '#!/bin/sh\n# Oakbloom AI in the terminal (written by Oakbloom at each start)\nROOT="%s"\n' "$ROOT"; cat <<'EOF'
if [ $# = 1 ]; then
  case "$1" in
    stop) exec sh "$ROOT/app/stop.sh" ;;
    uninstall) exec sh "$ROOT/app/uninstall.sh" --console ;;
    window)
      [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || { echo 'The window needs a desktop. This terminal has none.' >&2; exit 1; }
      if [ -f "$ROOT/terminal-only" ]; then rm -f "$ROOT/terminal-only"; sh "$ROOT/app/stop.sh" >/dev/null; fi
      exec sh "$ROOT/app/start.sh" --quiet ;;
  esac
fi
export OAK_ROOT="$ROOT"
# In a terminal this script stays in front (2.199): Fedora's terminal shows the whole command line of anything but a shell in the tab.
# Ctrl+C is terminal.js's to handle, so here it does nothing.
if [ -t 0 ] && [ -t 1 ]; then trap : INT; "$ROOT/node/bin/node" "$ROOT/app/terminal.js" "$@"; exit $?; fi
exec "$ROOT/node/bin/node" "$ROOT/app/terminal.js" "$@"
EOF
  } > "$CMD.tmp" && chmod 755 "$CMD.tmp" && mv "$CMD.tmp" "$CMD"
  [ "$INSTALLED" = 1 ] || info 'Added the command "oakbloom" for the terminal'
fi
[ "$INSTALLED" = 1 ] || [ -f "$ONLY" ] || info 'Added "Oakbloom AI" to the app grid (press Super and type Oakbloom)'

# --- Stop an earlier run, then start the Core ----------------------------------------------------------
if [ -f "$PID_FILE" ]; then
  OLD=$(cat "$PID_FILE" 2>/dev/null || true)
  if alive "$OLD" && grep -q 'core.js' "/proc/$OLD/cmdline" 2>/dev/null; then
    kill "$OLD" 2>/dev/null || true
    i=0; while alive "$OLD" && [ $i -lt 25 ]; do sleep 0.2; i=$((i + 1)); done    # 2.180.1: it stops its engines first; its port was still taken
  fi
  rm -f "$PID_FILE"
  # Also the engines of that run (each in its own process group), so the new version starts them with its settings.
  for n in engine.pid listener.pid voice.pid arcangel.pid; do
    E=$(cat "$ROOT/$n" 2>/dev/null || true)
    if alive "$E" && grep -qE 'llama|arcangel' "/proc/$E/cmdline" 2>/dev/null; then kill -KILL -- "-$E" 2>/dev/null || kill -KILL "$E" 2>/dev/null || true; fi
    rm -f "$ROOT/$n"
  done
  # 2.180.1: and what else that run left in Oakbloom's own folder (listening is a Python there), but not a terminal (Node.js).
  for d in /proc/[0-9]*; do
    a=$(tr '\0' '\n' 2>/dev/null < "$d/cmdline" | head -n 1) || true
    case "$a" in "$NODE_DIR"/*) ;; "$ROOT"/*) kill -KILL "${d#/proc/}" 2>/dev/null || true ;; esac
  done
fi
core_answers && fail "Port $PORT is already used by another program. Close it, or run: start.sh --port 3091"

step 'Starting Oakbloom Core'
KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
printf '%s' "$KEY" > "$KEY_FILE"
# 2.65: keep the previous start's log (it holds the [update] lines of an update that restarted the Core).
for l in core.log core.err.log; do [ -f "$LOG_DIR/$l" ] && mv -f "$LOG_DIR/$l" "$LOG_DIR/${l%.log}.prev.log"; done
cd "$APP_DIR"
if [ -f "$ONLY" ]; then export OAK_TERMINAL_ONLY=1; else unset OAK_TERMINAL_ONLY; fi
OAK_TOKEN="$KEY" OAK_PORT="$PORT" OAK_DATA="$DATA_DIR" OAK_ROOT="$ROOT" setsid "$NODE" "$APP_DIR/core.js" >"$LOG_DIR/core.log" 2>"$LOG_DIR/core.err.log" </dev/null &
CORE=$!
echo "$CORE" > "$PID_FILE"
READY=0
i=0
while [ $i -lt 30 ]; do
  alive "$CORE" || break
  if core_answers; then READY=1; break; fi
  sleep 0.5; i=$((i + 1))
done
[ "$READY" = 1 ] || fail "Oakbloom Core did not start.
$(tail -n 8 "$LOG_DIR/core.err.log" 2>/dev/null)"
info "Running on $URL (process $CORE)"

if [ "$NOWINDOW" = 0 ]; then
  step 'Opening the Oakbloom window'
  open_window
fi
if [ -f "$ONLY" ]; then
  case ":$PATH:" in *":$HOME/.local/bin:"*) info 'Type oakbloom in a terminal to use it.' ;; *) info 'Open a new terminal and type oakbloom to use it. If it is not found there, use ~/.local/bin/oakbloom' ;; esac
  info 'Oakbloom stops by itself a few minutes after you leave it.'
else
  info 'From now on, start Oakbloom from the app grid (press Super and type Oakbloom).'
  info 'Oakbloom stops by itself a few minutes after you close the window.'
fi
