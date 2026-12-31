# Locat Pi receiver 1.1.0

This optional Pi service accepts new encrypted Android database archives. The phone remains the server. This is a recovery copy, not a synchronized standby. Only the phone knows the archive password. Keep that password separately.

## Install on your Pi

Use a private terminal as your normal Pi user. The helper needs Debian, Python 3, OpenSSL, a working user systemd session, Tailscale and write access to the mounted ext4 drive at /mnt/seagate. It creates a new folder and refuses to overwrite an existing installation. Extract this ZIP and run from its directory.

```sh
bash setup.sh
```

Use the phone's Tailscale connection. Restrict TCP 19443 to the intended devices in your private network. Do not forward the port publicly. The helper does not change firewall rules or login persistence. If your user service stops on logout, enable lingering for that user only if desired.

On the phone open Server → Database. Set up scheduled backups, then tap Pair Raspberry Pi. Authenticate and paste the complete private LC1 line. Clear it from clipboard history. Pairing requests a new snapshot when hosting. Reopen Database and look for Last verified upload. If unavailable, check the Pi service and tap Send fresh backup. Scheduled uploads run with the server. A failed upload retries the same saved archive after five minutes, then doubles the delay up to four hours while hosting. Retry saved upload requests an earlier attempt. A newly completed scheduled snapshot supersedes the pending one. Disconnect Pi clears the retry queue.

## Check or revoke

```sh
systemctl --user status locat-receiver
ls -lt /mnt/seagate/locat-replica
```

The receiver keeps up to 10 GiB and never automatically deletes snapshots. Move older verified files to other private storage before the limit. Phone retention does not remove Pi copies. For another pairing line use the following in Bash.

```sh
receiver() {
  python3 "$HOME/.local/lib/locat-receiver/receiver.py" "$1" --bind "$(tailscale ip -4)" --folder /mnt/seagate/locat-replica
}
receiver pair
```

To invalidate the token stop the service, run `receiver rotate`, restart the service and pair again. Disconnecting on the phone stops future uploads from that installation. To disable the receiver use `systemctl --user disable --now locat-receiver.service`. The receiver certificate expires after 365 days. Reinitialize in a fresh private state directory and re-pair when it expires or the private address changes.

## Manual alternative and restore

For a different private IPv4 address or folder, skip setup.sh. Run the following with the same options for both commands, substituting your address and new private folder on a filesystem supporting hard links. Use a fresh --state directory if you already have a receiver.

```sh
python3 receiver.py init --bind 192.168.1.12 --folder "$HOME/locat-archives"
python3 receiver.py serve --bind 192.168.1.12 --folder "$HOME/locat-archives"
```

The service accepts one transfer at a time. The receipt checks bytes, not recoverability. To test recovery, privately copy a .locatdb file to an empty stopped test installation and choose Restore encrypted backup with its original password. Do not clear your existing app. Device-local chat history, private delivery queue, temporary attachments, limited-view payloads and active login sessions are outside new filtered snapshots. Older retained messages and consenting persistent conversations can be present. Readable history may require original device keys. Backups can outlive conversation retention. No administrative or download API is exposed.
