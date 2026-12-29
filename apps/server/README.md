# SapBot Headless Server (`@sapbot/server`)

24/7 Electron-free daemon runtime for running **SapBot** on a Linux VPS (GCP, Hostinger, or any Docker host) with full data portability (`Linux VPS ↔ Local Mac`).

## Running Locally (Dev / Node 22)

```bash
# Development (Bun)
bun run --cwd apps/server dev

# Build Node.js 22 LTS bundle & run
bun run --cwd apps/server build
SAPBOT_DATA_DIR=./tmp-sapbot-data node apps/server/dist/index.mjs
```

## Deploy on VPS via Docker Compose + Caddy HTTPS

Compose binds Caddy to `127.0.0.1` by default. Other computers need a tunnel or a reachable interface. For a private tunnel, keep the default and forward traffic to loopback. For direct HTTPS, point DNS to the server, set `SAPBOT_BIND_HOST` to the intended interface address, configure `SAPBOT_DOMAIN=bot.example.com` and `SAPBOT_PUBLIC_URL=https://bot.example.com`, and allow Caddy to receive traffic on ports 80 and 443. Changing the public URL alone leaves the ports on loopback. Do not expose the default plain HTTP endpoint publicly.

```bash
cd apps/server
cp .env.example .env
# Edit .env for SAPBOT_DOMAIN, SAPBOT_PUBLIC_URL, and SAPBOT_COMPUTER_NAME
# (Default target is `runner-desktop` with Xvfb virtual desktop; set `SAPBOT_DOCKER_TARGET=runner` for headless-only)
docker compose up -d --build
```

### Upgrading an Existing VPS Deployment Safely

Back up the database and vault key before applying forward-only SQLite migrations (currently `v41`), then rebuild and restart only the `sapbot` container without touching Caddy:

```bash
cd apps/server
./scripts/backup-pull.sh
git fetch origin main && git checkout main && git pull --ff-only origin main
docker compose build sapbot && docker compose up -d --no-deps sapbot
```

> **Transport Security Note (`SAPBOT_DOMAIN` & HTTPS):**
> The default `SAPBOT_DOMAIN=:80` serves plain HTTP and is intended **only** for local loopback (`127.0.0.1`), private LAN testing, or traffic already wrapped inside a trusted encrypted overlay/reverse tunnel (such as WireGuard, Tailscale, Cloudflare Tunnel, or SSH port forwarding).
> Whenever the server is reachable over the public internet, you **must** configure HTTPS (for example by setting `SAPBOT_DOMAIN=bot.example.com` and `SAPBOT_PUBLIC_URL=https://bot.example.com` so Caddy provisions TLS certificates automatically, or by terminating TLS at your own reverse proxy). SapBot Desktop and Mobile refuse to send credentials, bearer tokens, or Admin PINs over unencrypted `http://` to public addresses.

> **Browser Sandbox & Optional Docker Socket Security:**
> The server container runs Chromium as non-root (`USER sapbot`) with the Chromium OS sandbox **enabled by default**. When deploying with Docker, keep user namespaces or a compatible Chromium seccomp profile enabled (`seccomp:unconfined` only if your host kernel requires it, or opt out explicitly via `SAPBOT_BROWSER_NO_SANDBOX=1` on restricted kernels, which logs a runtime warning).
> Leave `SAPBOT_INSTALL_DOCKER_CLI=0` and the `/var/run/docker.sock` volume mount **disabled** on standard deployments — mounting the host Docker socket gives any compromised process inside the container root-equivalent control over the host machine.

To print the pairing URL, top-level pairing token, and scannable terminal QR code from the VPS (pass `--json` to suppress the QR banner for scripts):

```bash
docker compose exec sapbot node apps/server/dist/index.mjs --print-pairing
```

To validate your `.env`, Caddy bind host, Docker container health, `/dev/shm`, disk space, and volume ownership (`10001:10001`):

```bash
./scripts/vps-doctor.sh
```

## Environment Variables

| Variable                                 | Default                                       | Description                                                                                       |
| :--------------------------------------- | :-------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| `SAPBOT_IMAGE_TAG`                       | `0.9.0`                                       | Container image tag built and launched by `docker-compose.yml`.                                   |
| `SAPBOT_WEB_DASHBOARD`                   | `1`                                           | Serve the built-in zero-CDN Hosted Web Console at `GET /` and `/dashboard` (`0` to disable).      |
| `SAPBOT_A2A_ENABLED`                     | `1`                                           | Enable A2A JSON-RPC 2.0 (`/api/a2a`) and discovery card (`/.well-known/agent.json`).              |
| `SAPBOT_A2A_PUBLIC_SKILLS`               | `0`                                           | Keep `0` to redact internal agent metadata from unauthenticated `/.well-known/agent.json`.        |
| `SAPBOT_PLUGINS_DIR`                     | `/data/sapbot/plugins`                        | Directory scanned for user plugins (`sapbot-plugin.json` / `plugin.json`).                        |
| `SAPBOT_DATA_DIR`                        | `~/.sapbot-server` (`/data/sapbot` in Docker) | Single portable data directory (`sapbot.db`, `.vault-key`, `SapBot/`).                            |
| `SAPBOT_DB_PATH`                         | `$SAPBOT_DATA_DIR/sapbot.db`                  | Override SQLite database path.                                                                    |
| `SAPBOT_VAULT_KEY_PATH`                  | `$SAPBOT_DATA_DIR/.vault-key`                 | Override Vault key file path.                                                                     |
| `SAPBOT_WORKSPACE_DIR`                   | `$SAPBOT_DATA_DIR/SapBot`                     | Override `SapBot/` root workspace folder (Agents & Shared).                                       |
| `SAPBOT_BIND_HOST`                       | `127.0.0.1`                                   | Interface for published Caddy ports on the Docker host.                                           |
| `SAPBOT_BRIDGE_HOST`                     | `0.0.0.0`                                     | HTTP/WebSocket bind host.                                                                         |
| `SAPBOT_BRIDGE_PORT`                     | `4820`                                        | HTTP/WebSocket bind port.                                                                         |
| `SAPBOT_PUBLIC_URL`                      | _(empty)_                                     | Public HTTPS domain (e.g. `https://bot.yourdomain.com`) for QR pairing & CORS.                    |
| `SAPBOT_TRUST_PROXY`                     | `true` when `SAPBOT_PUBLIC_URL` is set        | Trust `X-Forwarded-For` / `X-Real-IP` only from private/loopback peers (Caddy).                   |
| `SAPBOT_TRUST_CLOUDFLARE_PROXY`          | `0`                                           | Honor `CF-Connecting-IP` only when set to `1`, or when `SAPBOT_CLOUDFLARED=1`.                    |
| `SAPBOT_COMPUTER_NAME`                   | _(optional)_                                  | Override computer host name shown in the server descriptor.                                       |
| `SAPBOT_DOCKER_TARGET`                   | `runner-desktop`                              | Docker target: `runner-desktop` (Xvfb + Openbox virtual X11 desktop) or `runner` (headless).      |
| `SAPBOT_XVFB_RESOLUTION`                 | `1280x800x24`                                 | Xvfb virtual display resolution when `SAPBOT_DOCKER_TARGET=runner-desktop`.                       |
| `SAPBOT_REMOTE_DESKTOP_ENABLED`          | `true` in `runner-desktop`, else unchanged    | Override whether Remote Desktop screen streaming is enabled on the VPS host.                      |
| `SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL` | `false` in `runner-desktop`, else DB (`true`) | Override interactive host approval on headless VPS (still protected by Bearer auth + Admin PIN).  |
| `SAPBOT_BROWSER_NO_SANDBOX`              | _(unset / `0`)_                               | Set `1` to pass `--no-sandbox` only when container runtime blocks Chromium userns/seccomp.        |
| `SAPBOT_INSTALL_DOCKER_CLI`              | `0`                                           | Optional build arg (`1` + `/var/run/docker.sock` gives root-equivalent host Docker access).       |
| `SAPBOT_PIPER_BIN`                       | _(auto-detected)_                             | Optional path to Linux `piper` neural TTS binary when using `piper-local` speech synthesis.       |
| `SAPBOT_PIPER_MODEL`                     | _(empty)_                                     | Optional `.onnx` voice model path for `piper-local` TTS (also configurable in Personal Settings). |

## Data Portability (`Mac ↔ VPS`)

The CLI export and `backup-pull.sh` produce separate files. `SAPBOT_BACKUP_PASSPHRASE` protects the vault key only. SQLite and the workspace archive remain readable. Use encrypted storage, keep the matching files together and check the checksum manifest before restoring.

For a full portable ZIP, a passphrase encrypts the database, vault key and included workspace files together. The manifest stays readable. Without a passphrase the ZIP is unencrypted. The HTTP export and restore limit is 128 MiB for the final file. Restore also limits each unpacked entry to 256 MiB and their total to 384 MiB. Review the manifest for skipped workspace files. Test the backup on disposable data before relying on it.

- **Export a portable backup** (safe across macOS `safeStorage` boundaries using `VACUUM INTO`):

  ```bash
  node apps/server/dist/index.mjs --export-backup /data/sapbot/backup-sapbot.db
  ```
- When moving the database across operating systems (`darwin ↔ linux`), `SapBotOrchestrator.reconcilePortablePaths()` automatically remaps `workspace_path` and attachment paths inside `SapBot/` to the destination OS root without losing chat history or agent memory.
- **Automated snapshot with retention** (captures DB, `.vault-key`, `SapBot/`, `.cli-home`, and `browser-profiles`; pass `--encrypt` with `SAPBOT_BACKUP_PASSPHRASE` for AES-256-CBC PBKDF2 full-bundle encryption):

  ```bash
  SAPBOT_BACKUP_DIR=/var/backups/sapbot SAPBOT_BACKUP_KEEP=7 ./apps/server/scripts/backup-pull.sh
  ```

- **1-command verified restore** (verifies SHA-256 manifest, restores DB/vault/workspace + optional `--restore-cli-auth`, `--restore-browser-profiles`, or `--all`, repairs UID `10001:10001` ownership, and verifies `/health`):

  ```bash
  ./apps/server/scripts/backup-restore.sh /var/backups/sapbot/sapbot-backup-YYYYMMDD-HHMMSSZ.db --all
  ```
