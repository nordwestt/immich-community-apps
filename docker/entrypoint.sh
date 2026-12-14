#!/bin/sh
# Make the data volume writable, then drop root privileges.
# If the container is started with `user:`, we are not root and just run.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${ICA_DATA_DIR:-/data}"
  chown -R node:node "${ICA_DATA_DIR:-/data}"
  exec su-exec node "$@"
fi
exec "$@"
