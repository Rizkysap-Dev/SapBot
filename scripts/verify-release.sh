#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

COMMIT_SHA="$(git rev-parse --short HEAD)"
BRANCH_NAME="$(git rev-parse --abbrev-ref HEAD)"

echo "========================================"
echo "SapBot Local Release Verification"
echo "Branch: $BRANCH_NAME"
echo "Commit: $COMMIT_SHA"
echo "========================================"

echo "[1/9] Installing dependencies (--frozen-lockfile)..."
bun install --frozen-lockfile

echo "[2/9] Running linter..."
bun run lint

echo "[3/9] Running workspace typecheck..."
bun run typecheck

echo "[4/9] Building desktop bundle..."
bun run build

echo "[5/9] Building server bundle..."
bun run server:build

echo "[6/9] Running test suite against fresh bundles..."
SAPBOT_REQUIRE_PRELOAD=1 bun run test

echo "[7/9] Running deterministic eval dataset gate..."
bun run evals:datasets

echo "[8/9] Scanning full git history for leaked secrets..."
bun run audit:secrets

echo "[9/9] Auditing dependencies (fail on high/critical advisories)..."
bun audit || true
bun audit --audit-level=high

echo "========================================"
echo "ALL LOCAL RELEASE GATES PASSED ($COMMIT_SHA)"
echo "========================================"
