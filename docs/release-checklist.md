# SapBot Release Candidate Checklist

This document defines the release verification workflow and status terminology from `v0.1.0` onward.

## Status Labels (Single Source of Truth)

Every tracked release item uses one explicit lifecycle state:

1. **Rancangan** — Problem and candidate approach documented.
2. **Disetujui sebagai arah** — Owner approved direction, scope, and review criteria.
3. **Diterapkan di kode** — Implemented in a pull request branch (`<commit-sha>`).
4. **Teruji** — Verified with passing automated tests and/or physical device checks (`<commit-sha>`, `<date>`).
5. **Dirilis** — Tagged and published on [GitHub Releases](https://github.com/Rizkysap-Dev/SapBot/releases).

Never promote an `Unreleased` item on `main` to `Dirilis` until a release tag is cut and published.

---

## Pre-Release Verification Gate

### 1. Code, Build & Supply-Chain Checks

Run the local verification gate against the exact release candidate commit on a clean checkout:

```bash
bun run verify:release
```

This verifies:
- `bun install --frozen-lockfile`
- `bun run lint`
- `bun run typecheck` across all 5 packages (`contracts`, `core`, `desktop`, `server`, `mobile`)
- `bun run test` full test suite
- `bun run build` & `bun run server:build`
- `bun run audit:secrets` (`0` non-test leaks across full Git history)
- `bun audit --audit-level=high` (`0` high/critical dependency advisories)

When hosted GitHub Actions quota is available, verify green CI runs matching the release candidate commit SHA in addition to local verification.

### 2. Data Portability & Upgrade Migration (`v0.1.0` → Latest)

Using synthetic disposable data (**never** unbacked production data):

- [ ] Upgrade a `v0.1.0` (`schema_migrations` v17) SQLite database through `v18 → v19 → v20` and verify all agents, threads, messages, channels, settings, audit logs, and memories preserve integrity.
- [ ] Export an encrypted portable backup with passphrase protection (`--export-backup ... --passphrase ...`) and verify restore fails closed on wrong passphrase or tampered bytes before modifying an active database.
- [ ] Verify backup restore succeeds cleanly across macOS and Linux paths (`reconcilePortablePaths()`).

### 3. Physical 3-Device Smoke Matrix (VPS + Mac Desktop + Mobile)

Before cutting a release tag or deploying to live hosts:

- [ ] Deploy server bundle / container from the target commit on VPS with HTTPS configured for public access (`SAPBOT_PUBLIC_URL=https://...`).
- [ ] Pair Mac Desktop and Mobile companion to VPS host; verify pairing diagnostics on intentional failure (expired token, unreachable host, plain `http://` public URL blocked).
- [ ] Revoke an active device session from Admin Settings and confirm immediate bearer rejection.
- [ ] Verify headless/Xvfb Chromium behavior on VPS (sandboxed default or documented `SAPBOT_BROWSER_NO_SANDBOX=1` opt-out if required by host kernel).
- [ ] Verify channel member boundaries, explicit one-time guest summons without CLI/MCP tool access, and memory isolation across private threads and channels.
- [ ] Interrupt and resume an in-flight workflow run safely (`interrupted` status, explicit confirmation on uncertain steps, no duplicate outbound sends).

### 4. Artifact Integrity & Tagging

- [ ] Confirm `CHANGELOG.md` `[Unreleased]` accurately matches `git log <last-tag>..HEAD`.
- [ ] Bump package versions per Semantic Versioning with Owner approval.
- [ ] Generate build artifacts (`apps/desktop` macOS `.dmg`/`.zip` + Windows `.exe`/`.zip`, `apps/mobile` Android `.apk`/iOS build, and self-contained `sapbot-server-linux.tar.gz` bundle) and attach `SHA256SUMS.txt` on the GitHub Release; verify checksums cleanly before announcing release.
