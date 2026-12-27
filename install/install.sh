#!/bin/sh
# Oakbloom AI - one-line install for Linux (2.75), like install.ps1 on Windows:
#   curl -fsSL https://raw.githubusercontent.com/oakbloom/oakbloom-ai/main/install/install.sh | sh
# --terminal (2.175, "Oakbloom Code"): only the "oakbloom" command, without the window; it also sets up the engine and a
# model:
#   curl -fsSL https://raw.githubusercontent.com/oakbloom/oakbloom-ai/main/install/install.sh | sh -s -- --terminal
# Finds the newest Oakbloom release on GitHub, downloads oakbloom-<version>.zip, checks it against the SHA-256 GitHub
# lists for it, unpacks it and runs its linux/start.sh (which installs into ~/.local/share/oakbloom, no root rights).
# OAKBLOOM_REPO and OAKBLOOM_API point it elsewhere (tests).
set -eu
REPO="${OAKBLOOM_REPO:-oakbloom/oakbloom-ai}"
API="${OAKBLOOM_API:-https://api.github.com}"
TERMINAL=''; [ "${1:-}" != --terminal ] || TERMINAL=--terminal
say() { printf '\033[32m==> %s\033[0m\n' "$1"; }
stop() { printf '\n    \033[31mx %s\033[0m\n    Nothing was installed. Another way: download the zip from\n    https://github.com/%s/releases\n' "$1" "$REPO" >&2; exit 1; }

[ "$(uname -s)" = Linux ] || stop 'This installer is for Linux.'
case "$(uname -m)" in x86_64|amd64|aarch64|arm64) ;; *) stop "Oakbloom needs a 64-bit computer (this is $(uname -m))." ;; esac
for t in curl tar xz sha256sum python3; do command -v "$t" >/dev/null 2>&1 || stop "$t is needed (sudo dnf install $t)."; done

say 'Looking for the newest Oakbloom on GitHub'
GH=0; command -v gh >/dev/null 2>&1 && gh auth token >/dev/null 2>&1 && GH=1
if [ "$GH" = 1 ]; then JSON=$(gh api "repos/$REPO/releases?per_page=10") || stop 'GitHub did not show the releases. Is this the right account? (gh auth status)'
else JSON=$(curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: Oakbloom-installer' "$API/repos/$REPO/releases?per_page=10") || stop 'GitHub did not show the releases. If you have access to them, sign in once and run this again: sudo dnf install gh; gh auth login'
fi
# The newest non-draft, non-pre-release asset named oakbloom-X.Y.Z.zip with a SHA-256: "name sum id url" (python3 is part
# of every Fedora install).
PICK=$(printf '%s' "$JSON" | python3 -I -c '
import json, re, sys
best = None
for r in json.load(sys.stdin):
    if r.get("draft") or r.get("prerelease"): continue
    for a in r.get("assets", []):
        m = re.fullmatch(r"oakbloom-(\d+)\.(\d+)\.(\d+)\.zip", a.get("name", ""))
        d = re.fullmatch(r"sha256:([0-9a-f]{64})", a.get("digest") or "")
        if m and d and (best is None or tuple(map(int, m.groups())) > best[0]):
            best = (tuple(map(int, m.groups())), a["name"], d.group(1), a["id"], a["browser_download_url"])
if best: print(*best[1:])
') || stop 'Could not read the list of releases.'
[ -n "$PICK" ] || stop 'GitHub has no Oakbloom release (with a checksum) to install yet.'
NAME=${PICK%% *}; REST=${PICK#* }; SUM=${REST%% *}; REST=${REST#* }; ID=${REST%% *}; URL=${REST#* }

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
say "Downloading $NAME"
if [ "$GH" = 1 ]; then gh api -H 'Accept: application/octet-stream' "repos/$REPO/releases/assets/$ID" > "$TMP/$NAME" || stop 'The download failed.'
else curl -fL --retry 3 -H 'User-Agent: Oakbloom-installer' -o "$TMP/$NAME" "$URL" || stop 'The download failed.'; fi
echo "$SUM  $TMP/$NAME" | sha256sum -c - >/dev/null 2>&1 || stop 'The downloaded file does not match its checksum on GitHub.'
echo '    Checksum matches.'
python3 -I -m zipfile -e "$TMP/$NAME" "$TMP/x" || stop 'The downloaded file could not be unpacked.'
START=$(find "$TMP/x" -path '*/linux/start.sh' | head -1)
[ -n "$START" ] && [ -f "$(dirname "$START")/../core/core.js" ] || stop 'The release file does not look like Oakbloom for Linux (no linux/start.sh).'
say 'Starting the Oakbloom setup'
sh "$START" $TERMINAL || { printf "    Oakbloom's setup stopped; the line above says why. After that, run the same command again.\n" >&2; exit 1; }
# The engine and a model: asked on the keyboard (this script itself comes through a pipe).
if [ -n "$TERMINAL" ]; then
  if ( : < /dev/tty ) 2>/dev/null; then "$HOME/.local/bin/oakbloom" setup < /dev/tty; else echo '    Next: type oakbloom setup in a terminal.'; fi
fi
