# Security Policy

## Architecture & Threat Model

**SapBot** is designed as a **single-owner, self-hosted** AI workspace with zero third-party relay servers:

- **Owner Authentication & Session Tokens**: Public bridge setup is gated by bootstrap pairing tokens, brute-force rate limiting, explicit `v17` device session approval/revocation, and short-lived ephemeral WebSocket tickets.
- **Secret Storage (`VaultKeyProtector`)**: Credentials, 2FA TOTP secrets, cards, and API keys are encrypted at rest with **AES-256-GCM** using a sealed master key (`safeStorage` on macOS or `0o600` keyfile on headless Linux).
- **Renderer & Execution Isolation**:
  - Electron renderer runs with `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`.
  - Destructive or privileged actions (full-access elevation, portable backup ZIP export, remote Mac Node tools) are gated by an explicit Owner Admin PIN and configurable risk tiers.
  - Shell execution enforces command guardrails, macOS Seatbelt sandboxing, and loop protection.
  - Webhooks, Voice TTS/STT endpoints, and Playwright browser sessions enforce DNS-rebinding and private-IP SSRF checks.

## Reporting a Vulnerability

This is a private repository. If you discover a security issue or credential exposure while operating or extending SapBot:

1. Avoid committing plaintext secrets, `.env` files, database snapshots, backup archives, vault-key files, or signing credentials into Git. `.gitignore` and `.dockerignore` exclude common local forms by default; review staged files and the Docker build context before sharing them. Ignore rules do not protect a file that was already committed.
2. Protect every backup in transit and at rest. With a passphrase, the full portable ZIP encrypts the database, vault key and included workspace files. Its manifest remains readable. The CLI passphrase only protects the separate vault key. The SQLite file and workspace archive require separate protection. See [backup formats](apps/server/README.md#data-portability-mac--vps).
3. Rotate any affected pairing tokens, device sessions, or provider API keys immediately from **Settings → Security / Devices / Vault**.
4. Open a private issue or document remediation steps directly in the repository before deploying a new build.
