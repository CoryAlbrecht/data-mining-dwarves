# Sourced by entrypoint.sh and healthcheck.sh: sets "$@" to the dotenvx -f list, highest priority
# first. The container's own environment (docker -e, compose environment:) beats every file,
# because dotenvx never overrides a variable that is already set.
#   /config/*.local.env  sorted by name (the shell sorts a glob)
#   /config/.env         the Install's settings, copied from the template on first start
#   /app/.env            the image's defaults: NODE_ENV=production, PORT=8787, CONFIG_DIR=/config
set --
for file in /config/*.local.env; do
  [ -f "$file" ] && set -- "$@" -f "$file"
done
set -- "$@" -f /config/.env -f /app/.env
