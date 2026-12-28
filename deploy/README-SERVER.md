# Locat Server — Complete Setup Guide (Pi, Linux, Windows, Docker)

## What "Locat Server" Actually Looks Like
Locat Server is **not** a separate app with its own weird interface—it is a lightweight background service (`node server/index.mjs`) that powers:
- Your **SQLite database** (accounts, sessions, settings, audit log, playlists, share links)
- Your **media & file disk** (Cinema 4K HLS, Music, Photos, **Files & Drop** 50+ GB transfers)
- **FFmpeg** (quality ladder `2160p → 144p`, scene clips, metadata)
- The **web UI (`dist/`)** — once started, opening the server URL gives you the exact same Locat UI, and signing in as **Admin** unlocks **Hub** (live telemetry) and **Administration** (users, invites, backups, logs, storage).

In the terminal, it simply prints:
```text
Locat development API listening on 127.0.0.1:8787
```

---

## Easiest Setup (Plex-Style — Zero Config on Home Wi-Fi)
1. **On your Windows PC:** Open **Locat** → right-click the **Locat tray icon** → check **Allow home Wi-Fi devices (LAN)** → click **Connect phone / QR code...**.
2. **On your Android phone / tablet:** Open **Locat** (`app-debug.apk`) — it automatically scans your Wi-Fi and lists your server! Tap it (or scan the QR code from **Hub**) → sign in → **done**.
3. **On a Raspberry Pi / Linux:** Run `sudo bash deploy/install-linux.sh` and choose **1) Home Wi-Fi mode** — it auto-discovers on your phone/PC/tablet with zero certs.

> Home Wi-Fi mode (`LOCAT_LAN_MODE=1`) allows private LAN / Tailscale IP addresses only and still blocks public/attacker `Host` headers. For remote access outside your home Wi-Fi, use **Tailscale HTTPS** (free).

---

## 1. Raspberry Pi / Linux Server (24/7 Home Server)
Requires **Node.js 24+** and **FFmpeg**.

```bash
git clone <your-repo-url> /opt/locat
cd /opt/locat/locat
sudo bash deploy/install-linux.sh
```

What you pick during setup:
1. **Tailscale HTTPS (recommended, free):** valid HTTPS certificate automatically, works at home **and** remotely (`https://<pi>.<tailnet>.ts.net`), zero browser/Android warnings.
2. **Direct LAN HTTPS (`openssl` cert):** works on home Wi-Fi with zero internet (`https://192.168.1.100:8787`). *(For warning-free trust on phones/browsers, replace the generated cert with one created by `mkcert`.)*
3. **Loopback only (`127.0.0.1:8787`):** for SSH tunnels or your own Nginx/Caddy reverse proxy.

Manage it afterwards:
```bash
sudo systemctl status locat
sudo journalctl -u locat -f
sudo systemctl restart locat
```

---

## 2. Windows PC Server
You have **two** options on Windows:

### Option A — Personal Desktop App (`locat-desktop.exe`)
Already includes bundled `node.exe`, `ffmpeg.exe`, `ffprobe.exe`, `server/`, and `dist/`. It runs the server locally on `http://127.0.0.1:8787` for that PC (and stores data in `%LOCALAPPDATA%\Locat\`).

### Option B — Windows Host Server (for phone, tablet, Pi, other PCs)
Use [start-windows-server.ps1](start-windows-server.ps1):

```powershell
# Localhost (great with USB `adb reverse tcp:8787 tcp:8787`)
powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode Local

# Phone/tablet over Tailscale HTTPS (free)
tailscale serve --bg --https=443 http://127.0.0.1:8787
powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode Tailscale -PublicOrigin https://your-pc.tailnet.ts.net

# Direct LAN HTTPS (with mkcert/openssl certs)
powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode LanTls -CertPath C:\locat\cert.pem -KeyPath C:\locat\key.pem -PublicOrigin https://192.168.1.6:8787
```

Add `-CreateAdmin` on first run to create your admin account immediately, or `-BuildIfMissing` if `dist/` hasn't been built yet.

---

## 3. Docker (Windows, Linux, or ARM64 Raspberry Pi)
The root repo includes `Dockerfile` and `compose.local.yml`:

```bash
# From D:\Projects\Locat (or /opt/locat)
export LOCAT_PUBLIC_ORIGIN=https://192.168.1.100:8787
export LOCAT_SHARED_MEDIA_DIR=/mnt/seagate
# Put cert.pem and key.pem in ./certs/
docker compose -f compose.local.yml up -d --build
```

Create your admin account inside the container:
```bash
docker compose -f compose.local.yml exec locat node server/admin-cli.mjs setup
```

---

## 4. Connecting Your Devices (Android APK, Browsers, Desktop)
- **Android APK (`app-debug.apk`):** Open the app → **Change server** → enter your server URL:
  - Tailscale: `https://<your-pi-or-pc>.<tailnet>.ts.net`
  - Direct LAN TLS: `https://192.168.1.100:8787` (Pi) or `https://192.168.1.6:8787` (PC)
  - USB quick test against PC: run `adb reverse tcp:8787 tcp:8787` and enter `http://127.0.0.1:8787`
- **Other PCs / Tablets / Smart TVs:** Open the exact same URL in any modern browser.
- **No-SSH Raspberry Pi file access:** Upload/download 50+ GB files through `/files` (**Files & Drop**).

---

## 5. How to Verify Your Server Is Healthy
1. Hit `https://<your-server>/api/server/info` — should return JSON with `serverId`, `schemaVersion`, and `features`.
2. Sign in as **Admin** → open **Hub** to see live telemetry (users, active sessions, DB size, uptime, FFmpeg/HW encoder status, media watcher, LAN discovery).
3. Run `Admin → Backups → Create backup` before any upgrade.

## 6. Optional: Matrix E2EE Messaging Sidecar
When you want encrypted self-hosted messaging across devices:
1. Run `node server/matrix-setup.mjs matrix.locat.home ./deploy/matrix-config/locat-appservice.json`
2. Configure `compose.matrix.yml` at the repo root with your Matrix homeserver image + `LOCAT_MATRIX_APPSERVICE_FILE` and restart Locat.
