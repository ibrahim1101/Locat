#!/bin/bash
# Run as the SSH user from a private, tested Locat UI 3 checkout.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
unit=locat-ui3.service
data=/var/lib/locat-ui3
db=$data/locat.sqlite
runner=(sudo -u locat-ui3 --)
check_service() {
  [[ $(systemctl show "$unit" -p ActiveState --value) == inactive &&
     $(systemctl show "$unit" -p User --value) == locat-ui3 &&
     $(systemctl show "$unit" -p UnitFileState --value) == disabled ]] ||
    { echo "Expected the disabled, inactive locat-ui3 service." >&2; exit 1; }
  systemctl cat "$unit" | grep -Fx "Environment=LOCAT_DATABASE_FILE=$db" >/dev/null ||
    { echo "Unexpected UI 3 database configuration." >&2; exit 1; }
}
check_service
echo "Preparing a verified, reversible reset of $db only."
stage=$("${runner[@]}" mktemp -d "$data/reset-XXXXXXXX")
# Only the service user runs the staged code. No systemd or original code changes.
tar -cf - server/*.mjs shared/*.mjs | "${runner[@]}" tar -xf - -C "$stage"
check_service
"${runner[@]}" env LOCAT_DATABASE_FILE="$db" node "$stage/server/reset-offline.mjs" --archive-and-reset
echo "Backup retained. Create your first UI 3 administrator now."
"${runner[@]}" env LOCAT_DATABASE_FILE="$db" node "$stage/server/admin-cli.mjs" setup
echo "UI 3 remains offline. The separate locat.service was not changed."
