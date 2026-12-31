#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
if [[ $EUID == 0 ]]; then echo "Run as your normal Pi user."; exit 1; fi
for command in python3 openssl systemctl mountpoint ip; do command -v "$command" >/dev/null; done
mountpoint -q /mnt/seagate || { echo "Mount /mnt/seagate first."; exit 1; }
address=$(ip -o -4 addr show dev tailscale0 | awk 'NR==1{split($4,a,"/");print a[1]}')
[[ "$address" =~ ^100\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Start Tailscale first."; exit 1; }
folder=/mnt/seagate/locat-replica
unit="$HOME/.config/systemd/user/locat-receiver.service"
dest="$HOME/.local/lib/locat-receiver"
if [[ -e "$unit" || -e "$dest" || -e "$HOME/.locat-receiver" ]]; then
 echo "Existing installation found. See README.md for recovery or pairing."
 exit 1
fi
if [[ -e "$folder" ]]; then echo "Choose a new private directory as shown in README.md."; exit 1; fi
mkdir -m 700 "$folder"
mkdir -p "$dest" "$(dirname "$unit")"
install -m 600 receiver.py "$dest/receiver.py"
python3 "$dest/receiver.py" init --bind "$address" --folder "$folder" >/dev/null
cat >"$unit" <<UNIT
[Unit]
Description=Locat encrypted snapshot receiver
StartLimitIntervalSec=0
[Service]
ExecStartPre=/usr/bin/mountpoint -q /mnt/seagate
ExecStart=/usr/bin/python3 "%h/.local/lib/locat-receiver/receiver.py" serve --bind $address --folder $folder
Restart=on-failure
RestartSec=30
NoNewPrivileges=yes
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now locat-receiver.service
sleep 1
systemctl --user is-active --quiet locat-receiver.service
echo "Paste this private line into Locat. Do not share it."
python3 "$dest/receiver.py" pair --bind "$address" --folder "$folder"
