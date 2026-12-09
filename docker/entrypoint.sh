#!/bin/sh
# Starts the server through dotenvx with the Install's env files (see env-files.sh). tini, PID 1,
# runs this; exec hands its place to dotenvx, which forwards SIGTERM to node.
set -eu

# Everything under /config belongs to the user the container runs as (the image's node user,
# 1000:1000, unless --user names another). Try a real write: a read-only mount or a directory
# owned by someone else both fail here, instead of later on the first save.
probe="/config/.write-test.$$"
uid=$(id -u)
gid=$(id -g)
if ! (: > "$probe") 2>/dev/null; then
  echo "dmd: /config is not writable by uid $uid, gid $gid." >&2
  echo "dmd: Mount /config read-write, and make it and everything in it belong to uid $uid," >&2
  echo "dmd: gid $gid, e.g. sudo chown -R $uid:$gid <host dir>." >&2
  echo "dmd: Or run as the host dir's owner: docker run --user <uid>:<gid>, or set" >&2
  echo "dmd: DWARVES_UID and DWARVES_GID for Compose." >&2
  echo "dmd: That needs a host dir, not a named volume." >&2
  exit 1
fi
rm -f "$probe"

# First start: the committed template, every tunable listed and commented out. Never overwritten.
if [ ! -e /config/.env ]; then
  cp /app/config/.env /config/.env
  echo "dmd: created /config/.env from the template; edit it and restart to change settings."
fi

. /app/docker/env-files.sh
exec /app/node_modules/.bin/dotenvx run --ignore=MISSING_ENV_FILE "$@" -- node apps/server/src/index.ts
