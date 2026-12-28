# Locat Virtual Gamepad Driver (`LocatGamepad`)

## Do you have to spend money for driver signing?
**Yes — for public / normal Windows 10 & 11 PCs.**
Windows enforces kernel-mode driver signing on every PC with Secure Boot enabled. To ship `LocatGamepad.sys` so any PC installs it without warnings or Test Signing mode, Microsoft requires:
1. An **EV Code Signing Certificate** (paid, typically ~\$200–\$500/year), and
2. Submission of the CAB created by `package-signing-cab.ps1` to the **Microsoft Partner Center Hardware Dashboard** for attestation/WHQL signing.

**Per project rules, paid signing is left as optional/planned.**

## What already works for \$0 (no driver, no signing)
- **Standard Windows Remote Game Controls** (`desktop/src/game_window.rs` + `desktop/src/desktop_control.rs` + `src/integration/GameControls.tsx`):
  - Full attended screen sharing (up to 1080p60 target + audio).
  - Keyboard/mouse + **Map standard controller** (Xbox/PlayStation/standard browser gamepad mapped to game keys and mouse actions).
  - Built-in safety controls (explicit local approval, foreground-window lock, F12 / Ctrl+Shift+X revoke, 10-min input timeout).
- **Normal Client & Server installers** build cleanly with zero driver required:
  ```powershell
  powershell -ExecutionPolicy Bypass -File D:\Projects\Locat\desktop\package-windows.ps1
  ```

## Where the driver development stops (already completed for \$0)
- `LocatGamepad.c`, `LocatGamepad.inf`, `LocatGamepad.vcxproj`, and `package-signing-cab.ps1` are **complete and compiled** (x64 unsigned `INF`/`SYS`/`CAT` built on GitHub Actions `windows-2025-vs2026` run `51980935852`).
- `desktop/src/virtual_gamepad.rs` (consent-gated exclusive HID writer, watchdog, neutral on close, F12 revoke) is **complete and compiled** into `locat-client.exe`.
- `desktop/package-windows.ps1` automatically verifies and bundles the driver **only** when you pass `-SignedGamepadDirectory` and `-SignTool`.

## Optional personal-only testing (\$0, local dev PC only — NOT recommended for daily gaming PCs)
If you ever want to test the unsigned `LocatGamepad.sys` strictly on your own test PC without paying for a certificate:
1. Create a self-signed test cert in an **Administrator** PowerShell:
   ```powershell
   $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=Locat Test Driver" -CertStoreLocation Cert:\CurrentUser\My
   ```
2. Sign `LocatGamepad.sys` & `LocatGamepad.cat` with `signtool sign /fd SHA256 /sha1 $cert.Thumbprint ...` (requires Windows SDK).
3. Trust that cert in `LocalMachine\Root` and `LocalMachine\TrustedPublisher`.
4. Enable Windows Test Signing (requires disabling Secure Boot on most PCs, **and breaks many anti-cheat games**):
   ```powershell
   bcdedit /set testsigning on
   ```
5. Reboot and install with `pnputil /add-driver LocatGamepad.inf /install`.
6. To revert: `bcdedit /set testsigning off` and reboot.
