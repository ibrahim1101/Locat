# Locat Desktop — Standalone Windows `.exe` (Tauri v2)

This directory prepares the native Windows desktop build for Locat using **Tauri v2** + your already-installed **Rust (`cargo` / `rustc`)** + Windows **WebView2** (produces a lightweight native `.exe` / NSIS installer instead of a heavy ~150 MB Electron bundle).

## Features Included in This Shell
- **Single-instance enforcement:** Clicking the Locat icon again brings the existing window forward.
- **Background tray activity:** Closing the window hides Locat to the Windows system tray instead of killing active downloads, media watchers, or message sync.
- **Automatic local API launch:** Spawns `node server/index.mjs` cleanly without a console flash (`CREATE_NO_WINDOW`) and stops it when quitting from the tray menu.
- **Same Titanium Ember UI & strict CSP** as the web app.

## Build the `.exe` (run in an online Windows PowerShell terminal)
```powershell
cd D:\Projects\Locat
npm run build
cargo install tauri-cli --locked
cd desktop
cargo tauri build
```
Output installers appear under `desktop/target/release/bundle/nsis/Locat_1.0.0_x64-setup.exe` and `msi/`.

The Windows release executable has been built locally. Installer distribution and clean-machine installation still need separate verification.

## Locat Server

Open **Locat Server · This PC** or **Locat Server · Raspberry Pi** from the Windows tray. The first launch opens a four-step wizard. Name the server, choose an administrator, pick a registration policy and review. Invitations, users, approved folders, account controls, backups and audit logs live in Administration. The normal Locat window is the client. Each host has a separate database.

The paired Pi uses a user service on loopback. The PC forwards the local port using its existing SSH key and pinned host key. No passwords or setup tokens belong in a shortcut. If first setup expires, close the host window and open it again. Folder access starts disabled on new private hosts.
