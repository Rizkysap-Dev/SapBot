# Contributing to SapBot

Thank you for your interest in contributing to **SapBot**! SapBot is an open-source, self-owned multi-agent AI workspace licensed under **[GNU AGPL-3.0](LICENSE)** with an optional **[Commercial License](COMMERCIAL_LICENSE.md)**.

## Contributor License Agreement (CLA)

Because SapBot is dual-licensed under **AGPL-3.0** and a **Commercial License**, all accepted contributions are subject to [CLA.md](CLA.md). You keep copyright ownership of your work while granting the maintainer permission to distribute it under both licenses. Please confirm the CLA checkbox in the pull request template when opening a PR.

## Development Setup

Use a dedicated development environment, synthetic test data, and separate test credentials. Never connect an unreviewed build to a production host or commit personal credentials.

Install **Bun `1.4.4`** (pinned in `package.json` and CI) and **Node.js 22 LTS** (for `@sapbot/server`).

From the repository root:

```bash
bun install --frozen-lockfile
bun run dev             # Desktop development (Electron + Vite)
bun run server          # Local headless server development (separate terminal)
bun run mobile          # Mobile companion development (Expo, separate terminal)
```

See [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [apps/server/README.md](apps/server/README.md) for platform-specific details.

## Repository Structure

| Path | Responsibility |
| --- | --- |
| `packages/contracts` | Platform-neutral Zod schemas, provider registry, IPC & WS protocol contracts |
| `packages/core` | Runtime, SQLite WAL persistence (`v1`–`v39`), Swarm, Memory/RAG, MCP, Bridges & Host Bridge |
| `apps/desktop` | Electron 45 + React 19 desktop application (macOS / Windows) |
| `apps/server` | Standalone Node 22 / Docker Compose + Caddy + Playwright/Xvfb VPS server |
| `apps/mobile` | Expo SDK 58 / React Native companion app (iOS / Android) |
| `bin` | Authenticated `sapbot-cli` command-line utility |
| `evals` | Deterministic & live evaluation benchmarks |
| `docs` | Architecture, release checklist, and technical documentation |

Keep platform-neutral logic in shared packages and respect the import boundaries enforced by `biome.json`.

## Pull Request Workflow

1. For large features or architectural changes, open an issue first to align on design and scope. Small bug fixes and documentation improvements can go straight to a PR.
2. Fork the repository or create a focused branch from the latest `main`:
   ```bash
   git switch main
   git pull --ff-only origin main
   git switch -c feat/my-improvement
   ```
3. Implement your change cleanly, add/update tests covering both success and failure cases, and update relevant docs.
4. Keep database migrations in `packages/core/src/storage/migrations.ts` strictly **forward-only** (and update `docs/ARCHITECTURE.md`, `docs/release-checklist.md`, and `packages/core/src/database.test.ts` when adding a new schema version).
5. Run the verification suite below and record actual results in the PR description.
6. Open a Pull Request against `main` using `.github/PULL_REQUEST_TEMPLATE.md`.

## Code & Commit Standards

- Follow the TypeScript and Biome formatting/linting rules (`bun run lint` / `bun run lint:fix`).
- Use [Conventional Commits](https://www.conventionalcommits.org/), e.g. `feat(core): add workflow validation`, `fix(mobile): handle reconnect state`, or `docs: clarify VPS setup`.
- Disclose any newly added third-party dependencies and ensure their licenses are compatible with AGPL-3.0 (and note any copyleft dependencies clearly).

## Verification

Run the standard CI checks before opening or updating a PR:

```bash
bun run lint
bun run typecheck
bun run build
bun run server:build
SAPBOT_REQUIRE_PRELOAD=1 bun run test
bun run eval
```

For full release verification (including Gitleaks history secret scan and high/critical dependency audit):

```bash
bun run verify:release
```

Do not claim a check passed unless you ran it and verified the output.

## Security & Code of Conduct

- Never commit secrets, `.env` files, tokens, private keys, database snapshots, or vault keys.
- Report security vulnerabilities privately via [SECURITY.md](SECURITY.md) rather than opening a public issue.
- All participants are expected to follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
