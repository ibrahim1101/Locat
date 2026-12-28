#!/usr/bin/env bash
set -euo pipefail

# Interactive installer for Locat Server on Raspberry Pi OS / Debian / Ubuntu.
# Usage: sudo bash deploy/install-linux.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
RUN_USER="${SUDO_USER:-$(whoami)}"
DATA_DIR="/var/lib/locat"
ENV_DIR="/etc/locat"
ENV_FILE="${ENV_DIR}/locat.env"
SERVICE_FILE="/etc/systemd/system/locat.service"

echo "=== Locat Server Installer (Linux / Raspberry Pi) ==="
echo "App directory : ${APP_DIR}"
echo "Service user  : ${RUN_USER}"
echo ""

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run with sudo: sudo bash deploy/install-linux.sh"
  exit 1
fi

if [[ -e "$SERVICE_FILE" || -e "$ENV_FILE" ]] || systemctl cat locat.service >/dev/null 2>&1; then
  echo "An existing Locat installation was found. This fresh installer will not replace it." >&2
  exit 1
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "${NODE_BIN}" ]]; then
  echo "ERROR: Node.js 24+ is not installed."
  echo "Install it via NodeSource or nvm, then re-run this script:"
  echo "  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -"
  echo "  sudo apt-get install -y nodejs ffmpeg"
  exit 1
fi

NODE_MAJOR="$("${NODE_BIN}" -p "process.versions.node.split('.')[0]")"
if [[ "${NODE_MAJOR}" -lt 24 ]]; then
  echo "ERROR: Node.js 24+ required (found v$("${NODE_BIN}" -v))."
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Installing ffmpeg (needed for Cinema HLS/clips)..."
  apt-get update && apt-get install -y --no-install-recommends ffmpeg
fi

echo ""
read -r -p "Media folder(s) to index (colon-separated, e.g. /mnt/seagate): " MEDIA_ROOTS
MEDIA_ROOTS="${MEDIA_ROOTS:-/mnt/seagate}"
read -r -p "Shared Files & Drop folder (default: ${MEDIA_ROOTS%%:*}/LocatShared): " FILES_DIR
FILES_DIR="${FILES_DIR:-${MEDIA_ROOTS%%:*}/LocatShared}"
read -r -p "Port (default: 8787): " PORT
PORT="${PORT:-8787}"

echo ""
echo "Select how devices will connect to this Locat server:"
echo "  1) Home Wi-Fi mode (Plex-style, zero certs, auto-discovers on phone/PC/tablet)"
echo "  2) Tailscale HTTPS (free, valid HTTPS at home and remotely)"
echo "  3) Direct LAN HTTPS (self-signed cert via openssl for home Wi-Fi IP)"
read -r -p "Choice [1-3, default 1]: " MODE
MODE="${MODE:-1}"

HOST="0.0.0.0"
TLS_BLOCK=""
LAN_IP="$(hostname -I | awk '{print $1}')"
ACCESS_URL="http://${LAN_IP:-127.0.0.1}:${PORT}"

if [[ "${MODE}" == "1" ]]; then
  HOST="0.0.0.0"
  TLS_BLOCK="LOCAT_LAN_MODE=1"
  ACCESS_URL="http://${LAN_IP:-127.0.0.1}:${PORT}"
elif [[ "${MODE}" == "2" ]]; then
  if ! command -v tailscale >/dev/null 2>&1; then
    echo "ERROR: Tailscale is not installed. Install it from https://tailscale.com/download/linux"
    echo "Or re-run this installer and pick option 1 (Home Wi-Fi mode)."
    exit 1
  fi
  DEFAULT_ORIGIN="$(tailscale status --json 2>/dev/null | "${NODE_BIN}" -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); const n=(d.Self?.DNSName||'').replace(/\.$/,''); if(n) console.log('https://'+n);" || true)"
  read -r -p "Tailscale HTTPS origin (default: ${DEFAULT_ORIGIN:-https://your-pi.tailnet.ts.net}): " PUBLIC_ORIGIN
  PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-${DEFAULT_ORIGIN}}"
  if [[ -z "${PUBLIC_ORIGIN}" || "${PUBLIC_ORIGIN}" != https://* ]]; then
    echo "ERROR: Enter a valid https:// Tailscale origin (e.g. https://raspberrypi.tail1234.ts.net)."
    exit 1
  fi
  HOST="127.0.0.1"
  TLS_BLOCK="LOCAT_TLS_TERMINATION=proxy
LOCAT_PROXY_PEERS=127.0.0.1,::1
LOCAT_PUBLIC_ORIGIN=${PUBLIC_ORIGIN}"
  ACCESS_URL="${PUBLIC_ORIGIN}"
  echo "Configuring Tailscale Serve -> http://127.0.0.1:${PORT} ..."
  tailscale serve --bg --https=443 "http://127.0.0.1:${PORT}" || echo "Run manually later: sudo tailscale serve --bg --https=443 http://127.0.0.1:${PORT}"
elif [[ "${MODE}" == "3" ]]; then
  if ! command -v openssl >/dev/null 2>&1; then
    apt-get update && apt-get install -y --no-install-recommends openssl
  fi
  read -r -p "LAN IP or hostname (default: ${LAN_IP}): " SERVER_IP
  SERVER_IP="${SERVER_IP:-${LAN_IP}}"
  CERT_DIR="${ENV_DIR}/certs"
  mkdir -p "${CERT_DIR}"
  if [[ ! -f "${CERT_DIR}/cert.pem" || ! -f "${CERT_DIR}/key.pem" ]]; then
    echo "Generating self-signed TLS certificate for ${SERVER_IP}..."
    openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
      -keyout "${CERT_DIR}/key.pem" \
      -out "${CERT_DIR}/cert.pem" \
      -subj "/CN=${SERVER_IP}" \
      -addext "subjectAltName=IP:${SERVER_IP},IP:127.0.0.1,DNS:localhost"
  fi
  chmod 600 "${CERT_DIR}/key.pem"
  chmod 644 "${CERT_DIR}/cert.pem"
  chown -R "${RUN_USER}:${RUN_USER}" "${CERT_DIR}"
  HOST="0.0.0.0"
  TLS_BLOCK="LOCAT_TLS_KEY=${CERT_DIR}/key.pem
LOCAT_TLS_CERT=${CERT_DIR}/cert.pem
LOCAT_PUBLIC_ORIGIN=https://${SERVER_IP}:${PORT}"
  ACCESS_URL="https://${SERVER_IP}:${PORT}"
fi

echo ""
echo "Preparing directories..."
mkdir -p "${DATA_DIR}" "${ENV_DIR}" "${FILES_DIR}"
chown -R "${RUN_USER}:${RUN_USER}" "${DATA_DIR}" "${FILES_DIR}"

echo "Writing ${ENV_FILE}..."
cat > "${ENV_FILE}" <<EOF
LOCAT_HOST=${HOST}
LOCAT_PORT=${PORT}
LOCAT_DATABASE_FILE=${DATA_DIR}/locat.sqlite
LOCAT_STATIC_DIR=${APP_DIR}/dist
LOCAT_MEDIA_AUTHORIZED_ROOTS=${MEDIA_ROOTS}
LOCAT_MEDIA_ACCESS_MODE=authenticated
LOCAT_FILES_DIR=${FILES_DIR}
LOCAT_LAN_DISCOVERY=1
${TLS_BLOCK}
EOF
chmod 600 "${ENV_FILE}"
chown "${RUN_USER}:${RUN_USER}" "${ENV_FILE}"

echo "Installing dependencies & building web UI (as ${RUN_USER})..."
su - "${RUN_USER}" -c "cd '${APP_DIR}' && npm ci && npm run build"

echo "Installing systemd service..."
cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Locat Private Ecosystem Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${NODE_BIN} server/index.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now locat
sleep 2
systemctl --no-pager --full status locat || true

echo ""
read -r -p "Create your Locat admin account now? [Y/n]: " CREATE_ADMIN
CREATE_ADMIN="${CREATE_ADMIN:-Y}"
if [[ "${CREATE_ADMIN}" =~ ^[Yy]$ ]]; then
  runuser -u "$RUN_USER" -- env LOCAT_DATABASE_FILE="$DATA_DIR/locat.sqlite" "$NODE_BIN" "$APP_DIR/server/admin-cli.mjs" setup
fi

echo ""
echo "=== Locat Server is installed! ==="
echo "Open on PC/Phone/Tablet : ${ACCESS_URL}"
echo "Live server logs        : sudo journalctl -u locat -f"
echo "Restart server          : sudo systemctl restart locat"
echo "Edit config             : sudo nano ${ENV_FILE}"
echo "Database location       : ${DATA_DIR}/locat.sqlite"
echo "Shared files folder     : ${FILES_DIR}"
