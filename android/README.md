# Locat Android App (`android/`)

This is a lightweight native Android WebView wrapper designed to connect directly to your **Locat server** (PC, Raspberry Pi, or Tailscale HTTPS address).

## What It Supports
- Full Locat UI (`Cinema`, `Music`, `Equalizer`, `Photos`, `Files & Drop`, `Vault`, `Secrets`, `Admin`, `Hub`)
- **Multiple file & camera uploads** (supports `capture="environment"` for Aadhaar / card / document scans)
- **Native `DownloadManager` for 50+ GB downloads** with resume support and cookie authentication
- Public servers require HTTPS. For LAN setup, enter your own server address and use a certificate trusted by Android.

## Build the APK
Your PC already has **JDK 21** and **Android SDK 35** installed (`C:\Users\ibrah\AppData\Local\Android\Sdk`).

1. Open `D:\Projects\Locat\android` in **Android Studio**.
2. Let Gradle sync (downloads Android Gradle Plugin + `androidx.*` dependencies once).
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** to produce `app-debug.apk` (or sign a release APK for permanent install).
4. Optional: copy `D:\Projects\Locat\android-config\google-services.json` into `android/app/` if you later add Firebase push notifications.
