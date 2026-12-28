# Locat Server and Remote

## Choose the host

Use **Locat Server - This PC** on the desktop for the Windows server. Use **Locat Server - Raspberry Pi** for the paired Pi. Both options are also in the Locat tray menu. The ordinary Locat window opens the client.

Each server manages its own accounts, registration rules, libraries and sessions. Use the credentials for the server you opened. The Windows host keeps working in the tray while its main window is closed. The private Pi service runs independently. Reaching it from this PC requires the paired SSH connection.

## Create the first administrator

1. Open the server shortcut. An existing host goes to administration or administrator sign-in.
2. Name a new server so you can distinguish it from your other hosts.
3. Pick a handle and a unique password of at least 12 characters. Follow any stricter minimum shown.
4. Leave registration closed, allow invitations, or review new requests yourself.
5. Check the summary and choose **Create server administrator**.

Setup expires after 15 minutes. Close the server window and reopen it from the shortcut for a new attempt. Opening the server webpage directly cannot authorize initial setup. Never share a setup link.

In Administration, review the approved media folders before enabling any. Only the owner can enable host libraries. Disabling a library stops access. Review old shares before re-enabling one.

## Share a screen

Sign in on both devices on the same server. Pair them in Link and verify the pairing on both sides. Open Remote and request the other screen. The host may deny the request or choose a screen to share. The viewer then connects. Requests expire after one minute.

- Share a single window when possible. Notifications in a shared display may be visible.
- The viewer can point to a spot on the host preview. This sends no mouse clicks or keystrokes to the desktop.
- Pause sends black frames while the capture remains open. Use Stop or press **Ctrl + Shift + X** in the focused Remote window to release capture.
- Sessions end after 20 minutes. Start a fresh request to continue.
- If a direct connection fails, check whether your administrator has configured a relay. Relay-only mode requires TURN. Traversal is optional.

Locat supports separately approved game controls for Windows hosts. See the [pre-release build handoff](REMOTE-3.0.3.md) for the update order and limitations.

## Separate Windows apps and Android

Install Locat Server on the Windows machine that hosts the database. Install Locat Client wherever you want to use the account. Both use Windows WebView2. Exit the older combined desktop application before starting Server so it can own port 8787. The original per-user Windows database is reused. Each app has its own window profile, so sign in again if asked.

Open the Raspberry Pi option in the Windows Server tray to create the first administrator through the private connection. The PC client can use Paired Raspberry Pi while this connection is open. Android includes a Home Raspberry Pi option for https://192.168.1.100:18443 and trusts this Pi certificate only for its address. The home listener accepts the 192.168.1.0/24 subnet. Use the same account on the same Pi for a combined library. A PC host account is separate.

The home IP is assigned dynamically. A router reservation for the Pi avoids address changes. The public certificate expires 26 December 2027. Replace the Pi certificate and update app trust before expiry. Do not distribute this home-specific build as a general installer. Devices without a trusted connection should never bypass certificate warnings.

## Link originals across devices

1. On the source device open Cinema, Music or Photos. Use **Link files** to choose individual files, including Android documents. Use **Link folder** on desktop for a local folder or an SMB share mounted in the operating system.
2. Review the count. A linked folder includes supported videos, audio and photos in subfolders. Individual file links are session-only. Supported desktop clients remember folder read grants in account-scoped local storage and offer Reconnect when needed. Up to 5,000 supported files can be linked in one session. There is no 256 MiB copy limit for links.
3. Enter a descriptive source name. Choose **Share with my devices** to list all the linked files for other sessions on your account. Every session on that account can read them. Use separate accounts for different people.
4. Leave the source app connected. Open the corresponding media section on another device using the same account and host. Allow about ten seconds for catalog changes.
5. Stop sharing at the source to revoke access. Unlinking removes the session references. Files already received cannot be recalled. On Windows, select **Keep sharing in tray**. Opt into **Resume sharing saved folders** only if new media in these folders should also be shared next time you sign in. Stop sharing turns off automatic resumption.

On Android connected to the Pi, use **Choose and share folder**. Allow notifications and select one folder in the Android picker. The service notification reports sharing status and can stop sharing. **Resume saved folder** reuses the read grant. **Forget folder** stops sharing and releases the grant. Android can limit foreground service time. Reopen the app to resume after a restart or network interruption. The provider must support seeking and report file sizes.

The server keeps a temporary catalog of names, sizes and media types. It requests file ranges as clients read them, including for previews, and forwards them without a permanent library copy. A full playback or download can still transfer the full file. The server can read relayed data. Playback depends on the receiving device's decoder. Server conversion is for server-hosted libraries.

**Copy files locally** remains available for offline app storage. It makes a separate local copy and has a 256 MiB selection limit.

## Remote
The game preset targets 60 fps. Select audio in the capture picker if supported and choose Enable sound as the viewer. Pause disables outgoing video and audio. Viewing begins without input. The Windows host can grant control to one foreground window. Controller mapping uses game keys and mouse messages. Games requiring raw input or XInput may ignore it.
