#!/bin/sh
# The image's HEALTHCHECK. A settings change such as PORT or TLS_CERT_FILE may live only in the
# env files, which the healthcheck process does not inherit from the server, so it loads the same
# files the same way (env-files.sh) and asks the server's own /api/health on its port, over HTTPS
# when TLS is on.
. /app/docker/env-files.sh
exec /app/node_modules/.bin/dotenvx run --quiet --ignore=MISSING_ENV_FILE "$@" -- node apps/server/src/healthcheck.ts
