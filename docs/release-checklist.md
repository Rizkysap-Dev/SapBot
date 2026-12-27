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
- `bun run typecheck` across all 5 packages (`contracts`, `core`, `desktop`, `server`, `mobile`) and `scripts/`
- `bun run build` and `bun run server:build`
- `SAPBOT_REQUIRE_PRELOAD=1 bun run test` against the fresh desktop preload
- `bun run audit:secrets` with Gitleaks 8.30.1 on the full history reachable from HEAD. Review any new match, including tests. Keep exceptions limited to individually reviewed fingerprints.
- `bun audit --audit-level=high` (`0` high/critical dependency advisories; enforced in both CI and release workflows)

When hosted GitHub Actions quota is available, verify green CI runs matching the release candidate commit SHA in addition to local verification.

### 2. Data Portability & Upgrade Migration (`v0.1.0` → Latest)

Using synthetic disposable data (**never** unbacked production data):

- [ ] Upgrade a `v0.1.0` (`schema_migrations` v17) SQLite database through the latest migration (`v45`) and verify all agents, threads, messages, channels, settings, audit logs, and memories preserve integrity.
- [ ] Treat SQLite schema migrations as **forward-only**: run `./apps/server/scripts/backup-pull.sh` (verifying its `.sha256` manifest) or `--export-backup` *before* upgrading server containers (`SAPBOT_IMAGE_TAG`) or macOS bundles (`scripts/install-mac.sh`); rolling back across schema versions requires restoring the pre-upgrade database backup alongside the prior image/bundle.
- [ ] Export a full portable ZIP with a passphrase and verify restore fails closed on wrong passphrase or tampered bytes before modifying an active database. Test the CLI backup separately. Its passphrase encrypts only the vault key.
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

- [ ] Confirm `CHANGELOG.md` `[Unreleased]` and target `## [<version>]` section match `git log <last-tag>..HEAD`.
- [ ] Bump root and workspace package versions per Semantic Versioning with Owner approval (`node scripts/verify-release-tag.mjs --tag v<version>`).
- [ ] Confirm tagged Android builds verify the uploaded APK SHA-256 digest before publication, and verify the APK certificate against the release keystore whenever `ANDROID_KEYSTORE_*` secrets are configured (falling back to Expo debug signing with a CI warning otherwise).
- [ ] Generate build artifacts (`apps/desktop` macOS `.dmg`/`.zip` + Windows `.exe`/`.zip`, `apps/mobile` Android `.apk`/iOS build, and self-contained `sapbot-server-linux.tar.gz` bundle with standalone `Dockerfile` + `docker-compose.yml`), attach `SHA256SUMS.txt` on the GitHub Release, verify checksums cleanly, and note signing status clearly (binaries are unsigned/ad-hoc unless signing & Apple notarization secrets are configured).

## Runtime dependency verification

- After a server dependency change, run `bun scripts/stage-server-bundle.mjs --manifest-out <empty-dir>/package.json`, then run `npm install --package-lock-only --ignore-scripts --no-audit --no-fund` there. Review and copy the resulting lock to `apps/server/production-lock.json`. Build both Docker targets and compare the component list from two clean installs on the same architecture.
- Inspect `/app/apps/server/components.cdx.json` and `/app/system-packages.tsv` in the image. Check distribution notices against installed package licenses and the system copyright files under `/usr/share/doc`.
- Inspect `components.json` in the packaged desktop resources and `out/{main,preload,renderer}/third-party-licenses.json` inside the application archive. Review missing licenses, notices, native assets and bundled third-party code before publishing.
- Test the messaging bridge with a dedicated account. Verify QR linking, reopening an existing session, attachment transfer, reconnect and logout. Keep a private backup of the stopped session before upgrading.
