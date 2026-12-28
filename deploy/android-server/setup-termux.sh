#!/usr/bin/env bash
set -euo pipefail

echo "=== Locat Android Server (Termux) Installer ==="
echo "1. Updating Termux packages..."
pkg update -y && pkg upgrade -y
pkg install -y nodejs ffmpeg git termux-api

echo "2. Acquiring WakeLock so Android keeps Locat Server running..."
termux-wake-lock || true

REPO_DIR="${HOME}/locat"
if [ ! -d "${REPO_DIR}/.git" ]; then
  echo "Enter your Locat GitHub repo URL (or press Enter for default):"
  read -r REPO_URL
  REPO_URL="${REPO_URL:-https://github.com/ibrahim/Locat.git}"
  git clone --depth 1 "${REPO_URL}" "${REPO_DIR}"
fi

cd "${REPO_DIR}"
npm install
npm run build

echo ""
echo "=== Starting Locat Server on Android ==="
echo "LAN HTTP:  http://<phone-ip>:8787"
echo "LAN HTTPS: https://<phone-ip>:18443"
echo "To share with people far away, run in a second Termux session:"
echo "  pkg install cloudflared && cloudflared tunnel --url https://127.0.0.1:18443"
echo "  (or install Tailscale from Play Store)"
echo ""

export LOCAT_LAN_DISCOVERY=1
export LOCAT_MEDIA_AUTHORIZED_ROOTS="${HOME}/storage/shared"
exec node server/index.mjs
