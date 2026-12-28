# External TURN & Global Federation Setup

## 1. External TURN Relay (`coturn`)
Locat already issues time-limited HMAC-SHA1 TURN credentials in `server/ice.mjs`.

1. Create `deploy/turn-secret.txt` containing a random 32–256 character non-space secret (never commit it).
2. Set `LOCAT_TURN_REALM=turn.yourdomain.com` and run:
   ```bash
   docker compose -f compose.turn.yml up -d
   ```
3. Open firewall/router ports: `3478/udp`, `3478/tcp`, `5349/tcp`, and `49152-49200/udp`.
4. Configure Locat Server environment:
   - `LOCAT_STUN_URLS=stun:turn.yourdomain.com:3478`
   - `LOCAT_TURN_URLS=turn:turn.yourdomain.com:3478?transport=udp,turn:turn.yourdomain.com:3478?transport=tcp`
   - `LOCAT_TURN_SECRET_FILE=/path/to/deploy/turn-secret.txt`

## 2. Global Matrix Federation
- Locat's built-in Node homeserver (`server/matrixLocalHomeserver.mjs`) is intentionally local/self-contained (single-server LAN/Tailscale E2EE without federation).
- For **global Matrix federation**, deploy Synapse with `compose.matrix.yml` behind a public domain + TLS reverse proxy (port `8448` or `.well-known/matrix/server`) and set `LOCAT_MATRIX_UPSTREAM`, `LOCAT_MATRIX_SERVER_NAME`, and `LOCAT_MATRIX_APPSERVICE_FILE`.
