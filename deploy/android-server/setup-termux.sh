#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
umask 077
: "${PREFIX:?Run this in Termux}"
base="$HOME/.locat-phone"
mkdir -p "$base/releases" "$base/data"
if ! command -v node >/dev/null || ! node -e 'require("node:sqlite");if(Number(process.versions.node.split(".")[0])<24)process.exit(1)' 2>/dev/null; then
  pkg update -y
  pkg install -y nodejs
fi
node -e 'require("node:sqlite");if(Number(process.versions.node.split(".")[0])<24)throw Error("Locat requires Node 24 or later")'
if ! command -v ffmpeg >/dev/null; then
  pkg install -y ffmpeg || echo "Media conversion will be unavailable until FFmpeg is installed."
fi
release=$(mktemp -d "$base/releases/locat.XXXXXXXX")
if grep -q '^__LOCAT_ARCHIVE__$' "$0"; then
  sed '1,/^__LOCAT_ARCHIVE__$/d' "$0" | base64 -d >"$release/locat.tar.gz"
  (cd "$release" && echo "ARCHIVE_SHA256  locat.tar.gz" | sha256sum -c - && tar xzf locat.tar.gz && rm locat.tar.gz)
else
  echo "Use the packaged Android installer or run deploy/android-server/package.sh on a built source tree."
  exit 1
fi
cd "$release"
test -s dist/index.html
node -e 'require("ws")'
ln -s "$release" "$release/current"
mv -Tf "$release/current" "$base/current"
cat >"$base/start" <<'START'
set -euo pipefail
umask 077
cd "$HOME/.locat-phone/current"
export LOCAT_HOST=127.0.0.1 LOCAT_PORT=18787 LOCAT_REQUIRE_SETUP=1
export LOCAT_DATABASE_FILE="$HOME/.locat-phone/data/locat.sqlite"
export LOCAT_STATIC_DIR="$PWD/dist"
export LOCAT_LAN_DISCOVERY=0 LOCAT_LAN_MODE=0
if ! node --input-type=module -e 'import {openDatabase} from "./server/database.mjs";const db=openDatabase(process.env.LOCAT_DATABASE_FILE);process.exitCode=db.hasAdmin()?0:1'; then
  echo "Create your local Locat administrator. This is separate from your PC account."
  node server/admin-cli.mjs setup
fi
if [[ ${1:-} == --lan ]]; then
  ip=${2:?Enter your phone Wi-Fi IPv4 address}
  node -e 'if(!require("node:net").isIPv4(process.argv[1])||!process.argv[1].startsWith("192.168."))throw Error("Choose the phone Wi-Fi address on a 192.168.x.x network")' "$ip"
  command -v openssl >/dev/null || pkg install -y openssl-tool
  export LOCAT_HOME_HTTPS="$ip"
  export LOCAT_HOME_CERT="$HOME/.locat-phone/data/$ip.crt"
  export LOCAT_HOME_KEY="$HOME/.locat-phone/data/$ip.key"
  if [[ ! -s "$LOCAT_HOME_KEY" || ! -s "$LOCAT_HOME_CERT" ]]; then
    openssl req -x509 -newkey rsa:3072 -nodes -days 365 -subj "/CN=$ip" -addext "subjectAltName=IP:$ip" -keyout "$LOCAT_HOME_KEY" -out "$LOCAT_HOME_CERT"
  fi
  echo "Same Wi-Fi only: https://$ip:18443. Compare the fingerprint before trusting this device."
  openssl x509 -in "$LOCAT_HOME_CERT" -noout -sha256 -fingerprint
elif [[ -n "${LOCAT_HOME_HTTPS:-}" ]]; then
  : "${LOCAT_HOME_CERT:?Provide a trusted HTTPS certificate}" "${LOCAT_HOME_KEY:?Provide the certificate key}"
fi
echo "Open Locat Preview > Open full Locat, or http://127.0.0.1:18787 on this phone. Ctrl+C stops the server."
exec node server/index.mjs
START
mkdir -p "$PREFIX/bin"
if [[ -e "$PREFIX/bin/locat-start" ]] && ! grep -q -F '.locat-phone/start' "$PREFIX/bin/locat-start"; then
  echo 'An unrelated locat-start already exists. Use bash ~/.locat-phone/start instead.'
else
  printf '#!%s/bin/bash\nexec bash "$HOME/.locat-phone/start" "$@"\n' "$PREFIX" >"$PREFIX/bin/locat-start"
  chmod 700 "$PREFIX/bin/locat-start"
fi
exec bash "$base/start"
