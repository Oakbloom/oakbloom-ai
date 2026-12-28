#!/bin/bash
# Runs the everyday jobs in a throw-away Fedora container: ./start.sh OUT [run.py's options]
# The engine must answer on 127.0.0.1:9940 (engine.js here, or llama serve). Needs podman or docker, and node on this computer's PATH.
set -e
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd); OUT=$(mkdir -p "$1" && cd "$1" && pwd); shift
BOX=$(command -v podman || command -v docker); NODE=$(dirname "$(dirname "$(readlink -f "${NODE:-$(command -v node)}")")")
if ! $BOX image inspect oakbloom-everyday >/dev/null 2>&1; then
  T=$(mktemp -d); cp "$HERE/Containerfile" "$T"; cat "${EXTRA_CA:-/dev/null}" > "$T/ca.pem"
  $BOX build --network host -t oakbloom-everyday -f "$T/Containerfile" "$T"; rm -rf "$T"
fi
MORE=(); case "$BOX" in *podman) MORE=(--userns=keep-id:uid=1000,gid=1000 --security-opt label=disable) ;; *) chmod 777 "$OUT" ;; esac
[ -n "$HARDWARE" ] && MORE+=(-v "$(readlink -f "$HARDWARE"):/hw.json:ro" -e OAK_TEST_HARDWARE=/hw.json)   # a made-up computer, for the choice of model
exec $BOX run --rm --name oakbloom-everyday --network host --shm-size=1g --security-opt seccomp=unconfined --user alex -w /home/alex "${MORE[@]}" -v oakbloom-everyday-home:/home/alex \
  -v "$NODE:/opt/node:ro" -v "$REPO:/src:ro" -v "$OUT:/out" -e HOME=/home/alex -e PATH=/opt/node/bin:/usr/bin:/usr/sbin -e PYTHONDONTWRITEBYTECODE=1 -e OAK_BROWSER=/usr/bin/chromium-browser \
  oakbloom-everyday python3 /src/test-setup/everyday/run.py --engine http://127.0.0.1:9940 --out /out "$@"
