# Contributing to SapBot

Thank you for helping improve SapBot. This guide defines the development and review process for authorized contributors to this private, proprietary project.

## Access and contribution rights

Participation is by invitation only. Repository access authorizes only the activities approved by the project owner; it does not transfer ownership or grant redistribution rights. The [LICENSE](LICENSE) and any applicable written contributor agreement govern the use of proprietary material. Complete the required contributor and confidentiality agreements before receiving access or submitting work. Do not submit material you lack permission to contribute. Disclose third-party code, assets, dependencies and applicable license obligations before integration. Contribution credit does not imply equity, compensation or a transfer of intellectual property; those matters are governed by separate agreements.

## Development setup

Use a dedicated development environment, synthetic test data and separate test credentials. Never connect an unreviewed build to a production instance or use production backups for routine testing.

Install Bun 1.4.4, as pinned in the root package configuration and CI. Use macOS for desktop-specific development, Linux with Node.js 22 and Docker for server deployment testing, and the appropriate Expo/mobile development environment for mobile work. See [README.md](README.md), [architecture documentation](docs/ARCHITECTURE.md) and [server documentation](apps/server/README.md) for platform-specific instructions.

From the repository root:

```bash
bun install --frozen-lockfile
bun run dev             # Desktop development
bun run server          # Local server development (separate terminal)
bun run mobile          # Mobile development (separate terminal)
```

Start only the components needed for the assigned task. Keep local configuration and credentials outside version control.

## Repository structure

| Path | Responsibility |
| --- | --- |
| `packages/contracts` | Shared schemas and protocol contracts |
| `packages/core` | Runtime, persistence and shared services |
| `apps/desktop` | Desktop application |
| `apps/server` | Server and deployment stack |
| `apps/mobile` | Mobile companion |
| `bin` | Command-line utilities |
| `evals` | Deterministic & live evaluation benchmarks |
| `docs` | Architecture and technical documentation |

Keep platform-neutral logic in shared packages where appropriate. Coordinate contract, persistence and protocol changes across affected clients.

## Workflow

1. Discuss substantial changes in an issue before implementation. Small fixes may proceed directly to a pull request if their scope is clear.
2. Create a focused branch from the latest `main`. Use `feature/<short-name>`, `fix/<short-name>`, `docs/<short-name>` or `refactor/<short-name>`.
3. Implement the agreed scope, add or update tests, and update relevant documentation. Obtain approval before major architectural changes, new dependencies with material licensing implications, changes to authentication or permissions, destructive migrations, or changes to release infrastructure.
4. Run the applicable checks below and document their actual results.
5. Open a pull request against `main` using the repository template. Link the relevant issue when available.
6. Address review feedback and resolve outstanding concerns. The project owner authorizes merges and production releases. Do not push directly to `main`, force-push shared branches, or bypass review.

Example branch setup:

```bash
git switch main
git pull --ff-only origin main
git switch -c feature/example
```

## Code and commit standards

Follow the existing TypeScript conventions and Biome configuration. Prefer focused changes, explicit contracts, meaningful error handling and tests covering failures as well as successful behavior. Avoid unrelated formatting or refactoring. Preserve backward compatibility where feasible and document breaking changes, migration requirements and rollback procedures.

Use Conventional Commits, such as `feat(core): add workflow validation`, `fix(mobile): handle reconnect state` or `docs: clarify setup instructions`. Do not include credentials or confidential operational details in commit messages.

## Verification

For source changes, run the relevant repository checks. The standard CI verification sequence is:

```bash
bun run lint
bun run typecheck
bun run build
bun run server:build
SAPBOT_REQUIRE_PRELOAD=1 bun run test
bun run eval
```

Run affected platform checks as applicable, including `bun run test:desktop` and `bun run test:mobile`. Test cross-client compatibility when changing shared contracts. For database changes, verify migration from supported prior versions and recovery or rollback using disposable data. For documentation-only changes, review links, formatting and accuracy; record non-applicable build checks as such.

If a check cannot run, report the reason and alternative evidence. Do not claim a check passed unless it actually ran successfully. A CI infrastructure failure is not proof that the change passed; the owner must review substitute verification before merging.

### Local release verification

When preparing a release candidate or substituting for hosted CI runs, execute the repeatable local release gate from a clean checkout:

```bash
bun run verify:release
```

This runs `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun run build`, `bun run server:build`, `SAPBOT_REQUIRE_PRELOAD=1 bun run test`, `bun run audit:secrets` (redacted Git history secret scan), and dependency auditing (`bun audit --audit-level=high`), reporting the active branch and commit SHA.

## Security and confidentiality

Follow [SECURITY.md](SECURITY.md). Never commit secrets, `.env` files, tokens, private keys, database snapshots, vault keys, production logs or confidential user data. Review staged changes and attachments before pushing. Keep proprietary source and internal discussions within approved systems; do not upload or disclose them to external parties or services without authorization. Use least-privilege credentials and report accidental exposure promptly. Report vulnerabilities privately to the project owner or designated security contact; do not include sensitive exploit details in ordinary issues or public channels.

## Review and release

A pull request must have documented verification, resolved review findings, and owner approval before merge. Where available, repository protection should enforce these requirements; otherwise they remain mandatory team policy. The owner determines release scope and version according to Semantic Versioning and the project's pre-1.0 status. Update `CHANGELOG.md` when the change warrants a release note. Only authorized release maintainers may create release tags, publish artifacts or deploy production builds, with owner approval.

See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for professional conduct expectations.
