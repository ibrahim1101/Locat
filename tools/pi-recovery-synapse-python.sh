#!/bin/sh
set -eu
exec docker run --rm --network host --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD,dst=$PWD" --workdir "$PWD" \
  --entrypoint /usr/local/bin/python matrixdotorg/synapse:v1.163.0 "$@"
# End of launcher.
