#!/bin/bash
# Oakbloom - runs a command with Intel's oneAPI set up around it (2.170): the ArcAngel build and its server.
#   bash env.sh <oneAPI folder> <command> [arguments]        (as server/run.sh of ArcAngel does it)
oneapi=$1; shift
# shellcheck disable=SC1091
. "$oneapi/setvars.sh" --force >/dev/null 2>&1 || true
export LD_LIBRARY_PATH="$oneapi/compiler/latest/lib:$oneapi/tbb/latest/lib:$oneapi/umf/latest/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$@"
