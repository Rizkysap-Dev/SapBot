# Security Policy

## Supported Versions

Support status (reviewed December 28, 2026):

| Version Line | Status | Notes |
| --- | --- | --- |
| `main` | Active development | Receives all fixes and security hardening |
| `v0.11.x` | Supported (current) | Receives security and stability patch releases |
| `v0.10.x` | Security fixes only | Maintained until superseded by the next minor release |
| `< v0.10.0` | Unsupported | Upgrade to the latest `v0.11.x` release |

## Architecture & Threat Model

**SapBot** is designed as a **single-owner, self-hosted** AI workspace with zero mandatory third-party relay servers:

- **Owner Authentication & Session Tokens**: Public bridge setup is gated by bootstrap pairing tokens, brute-force rate limiting, explicit device session approval/revocation, and short-lived ephemeral WebSocket tickets.
- **Secret Storage (`VaultKeyProtector`)**: Credentials, 2FA TOTP secrets, cards, external BYOA/AG-UI agent tokens, and API keys are encrypted at rest with **AES-256-GCM** using a sealed master key (`safeStorage` on macOS or `0o600` keyfile on headless Linux).
- **Renderer & Execution Isolation**:
  - Electron renderer runs with `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`.
  - Destructive or privileged actions (full-access elevation, portable backup ZIP export, external BYOA registration, Swarm launch over HTTP, checkpoint restores, remote Mac Node tools) are gated by an explicit Owner Admin PIN (with optional Touch ID / Face ID / OS keychain unlock) and configurable risk tiers.
  - **Mode Turbo** (per-agent or Global Turbo) requires explicit Admin-PIN-gated risk acknowledgment and allows unrestricted autonomous execution without confirmation popups, while **Emergency Stop (ESTOP)** can halt all turns, routines, workflows, and bridges immediately.
  - Shell execution enforces command guardrails, macOS Seatbelt sandboxing, and loop protection; `execute_code` runs inside an isolated QuickJS WASM sandbox.
  - Webhooks, MCP servers (with Capability Consent cards), external BYOA/AG-UI endpoints, Voice TTS/STT endpoints, and Playwright browser sessions enforce DNS-rebinding and private-IP SSRF validation.
- **Supply Chain & Secret Scanning**: CI and `bun run verify:release` enforce full-history secret scanning (`bun run audit:secrets` via Gitleaks) and `bun audit --audit-level=high`.

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues or pull requests.**

Instead, report vulnerabilities privately using **GitHub Private Vulnerability Reporting** or our dedicated security email:

- **GitHub Private Advisory (Preferred):** [Create a Private Security Advisory](https://github.com/Rizkysap-Dev/SapBot/security/advisories/new)
- **Security Email:** [security@sapdev.dev](mailto:security@sapdev.dev)

Please include:
1. A clear description of the vulnerability and affected component/version.
2. Minimal reproduction steps or proof-of-concept.
3. Estimated impact and any suggested remediation.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Operator Best Practices

1. Never commit plaintext secrets, `.env` files, database snapshots, backup archives, vault-key files, or signing credentials into Git.
2. Protect every backup in transit and at rest. With a passphrase, the full portable ZIP encrypts the database, vault key, and included workspace files (the manifest remains readable). The CLI passphrase only protects the separate vault key — see [backup formats](apps/server/README.md#data-portability-mac--vps).
3. Rotate any affected pairing tokens, device sessions, or provider API keys immediately from **Settings → Security / Devices / Vault**.
