# Running Locat on Raspberry Pi / Linux (No SSH Needed Day-to-Day)

## Existing Pi hosts

Check the service name before installing. A machine with both `locat.service` and `locat-ui3.service` can have two separate applications, data directories and ports. The fresh installer refuses to overwrite an existing service. Leave the original service and any modified checkout intact.

For the legacy UI 3 unit, confirm its database path and service user. Run the wizard from the matching, current UI 3 code with that exact database selected. The wizard refuses a second administrator and never promotes an existing username.

```bash
sudo -u locat-ui3 env LOCAT_DATABASE_FILE=/var/lib/locat-ui3/locat.sqlite node server/admin-cli.mjs setup
```

Only for an intentional reset of the disabled and inactive UI 3 service, run `bash deploy/reset-pi-ui3.sh` from the tested checkout. It retains the original database and a verified backup in a private pre-reset directory, creates a new server identity and asks for the first administrator. It leaves both services and all media files alone. Do not repeat the reset to retry account creation. The previous binary may be unable to open the new schema. Keep the service offline until the matching code is installed.

## Fresh installation
Copy or clone this repo onto your Raspberry Pi (or Linux server), then run:

```bash
cd /opt/locat/locat
sudo bash deploy/install-linux.sh
```

The installer checks **Node.js 24+** and **FFmpeg**, builds the web UI (`dist/`), configures **HTTPS properly** (Tailscale Serve or direct LAN TLS), installs the `systemd` service (`locat`), creates your admin account, and prints the URL for your phone/PC/tablet.

> **Important:** Locat enforces HTTPS whenever `LOCAT_HOST` is not `127.0.0.1` (`server/config.mjs`). The old plain-HTTP `http://192.168.1.100:8787` setup will refuse to start on `0.0.0.0` without TLS or a Tailscale/Nginx HTTPS proxy.

## Manual `systemd` Setup

For a new installation only. This template uses the existing account `pi`. Substitute the actual service user in the template and directory ownership command if needed.
1. Build once:
   ```bash
   cd /opt/locat/locat
   npm ci && npm run build
   ```
2. Copy config template and edit it:
   ```bash
   sudo mkdir -p /etc/locat
   sudo install -d -m 700 -o pi /var/lib/locat
   sudo cp deploy/locat.env.example /etc/locat/locat.env
   sudo nano /etc/locat/locat.env
   ```
3. Install & start service:
   ```bash
   sudo cp deploy/locat-pi.service /etc/systemd/system/locat.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now locat
   ```
4. Create your admin account:
   ```bash
   sudo -u "$(systemctl show locat.service -p User --value)" env LOCAT_DATABASE_FILE=/var/lib/locat/locat.sqlite node server/admin-cli.mjs setup
   ```

## Everyday Commands
- Status: `sudo systemctl status locat`
- Live logs: `sudo journalctl -u locat -f`
- Restart: `sudo systemctl restart locat`
- Back up SQLite DB: `LOCAT_DATABASE_FILE=/var/lib/locat/locat.sqlite node server/backup.mjs /path/to/new-backup.sqlite` (or click **Backup** in **Admin → Backups**)

## Full Cross-Platform Guide (Windows, Linux, Pi, Docker)
See [README-SERVER.md](README-SERVER.md).
