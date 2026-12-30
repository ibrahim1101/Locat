#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out=${1:-Locat-Server-1.0.4.sh}
test -s dist/index.html
test -f node_modules/ws/LICENSE
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
tar czf "$archive" --exclude='*.test.mjs' --exclude='server/data' dist server/*.mjs shared node_modules/ws package.json LICENSE
digest=$(sha256sum "$archive" | cut -d' ' -f1)
{
  sed "s/ARCHIVE_SHA256/$digest/" deploy/android-server/setup-termux.sh
  echo '__LOCAT_ARCHIVE__'
  base64 "$archive"
} >"$out"
