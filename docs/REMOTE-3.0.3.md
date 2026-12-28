# Locat 3.0.3 · Build handoff

## Choose the server

- **Home Pi** — Extract Locat-Pi-UI-3.0.3.zip on the paired Windows PC. Open **Update Locat Pi UI.cmd** from the extracted folder and approve the update when ready. It uses your existing SSH pairing and checks the archive digest before replacing the interface. The previous UI stays in an isolated backup on the Pi. No SSH key is included. This is a home-specific package.
- **Windows host** — Quit Locat Server from its tray before running the Windows Server installer. This updates the server-hosted web app for devices using the Windows host. It does not update the Pi.
- **Windows gaming PC** — Quit the old client and run the Client installer. Connect to the updated host. For the Pi, use the paired PC connection through the Server tray. Native game permissions are limited to the local PC, paired Pi and configured home Pi origins.
- **Android viewer** — Install the 3.0.3 debug APK and choose the same server. The Remote screen is delivered by the server. The APK alone cannot update an older server interface.

## Attended game session

1. Sign into the same account on two devices. Pair them in Devices, compare codes and approve on both.
2. On the gaming PC, open Remote in the Windows client. Choose the game video preset and opt into audio if desired. On the viewer, request the gaming PC screen.
3. The PC user selects the game window, including its audio where available. The viewer connects and can enable sound. Sharing starts in view-only mode.
4. On the PC choose **Allow game controls**. Confirm locally, then focus the game within five seconds. Confirm the window title only if it is the same game you intended to share. Windows capture and input targets are selected separately. Never approve sensitive windows.
5. On the viewer choose **Take controls**. Use the picture for left and right clicks or drag. The touch bar provides movement, jump, use, reload and menu. Enable **Map standard controller** for a gamepad recognized by the viewer.
6. Press F12 on the host or switch away from the game to revoke control. Use **Stop session** to end capture. Ctrl + Shift + X works in the focused Remote window.

Input is limited to the approved foreground Windows window. The session has a ten-minute input limit, a two-second native input timeout and a twenty-minute video limit. The game preset requests up to 1080p at 60 fps. Actual throughput depends on the display, capture engine and network.

| Input | Mapping |
| --- | --- |
| Keyboard | WASD, QERF, ZXCV, digits 1–4, Space, arrows, Escape, Enter and Tab |
| Left stick and D-pad | WASD and arrows |
| Right stick | Pointer position |
| Right and left triggers | Left and right mouse buttons |
| A, B, X, Y | Space, C, R, E |
| Shoulder buttons, Back, Start | Q, F, Tab, Escape |

This uses foreground Win32 window messages. A game that requires raw relative input, XInput, an elevated process or anti-cheat integration may reject them. No virtual driver, OS-wide input or unattended access is included. Android is a viewer for this Windows input path. These builds have not been runtime tested.

## Messaging on the Pi

The Pi runs its own Synapse and PostgreSQL services. Locat connects to Synapse on Pi loopback. No separate messaging password is required for managed provisioning.

If the Pi is unclaimed, create its first administrator through the Windows Server tray. Connect each device to the Pi account and open Account settings → Messaging device → Set up messaging device → Create and bind managed session. Compare device identities before trusting contacts. The Windows host has a separate database and does not inherit the Pi messaging configuration.

Protect the Pi messaging directory, database volume, signing key and application service registration together. The Locat SQLite backup alone cannot restore Synapse.
