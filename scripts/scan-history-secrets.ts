#!/usr/bin/env bun
import { execFileSync, spawnSync } from "node:child_process";

const version = "8.30.1";
const probe = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
if (probe.status !== 0 || probe.stdout.trim() !== version) {
  console.error(`Install Gitleaks ${version} to scan the repository history.`);
  process.exit(2);
}
if (execFileSync("git", ["rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() !== "false") {
  console.error("Fetch the full history before scanning.");
  process.exit(2);
}

// Scan exactly the history reachable from the checkout in both local and CI runs.
// Ignore only reviewed historical fingerprints. New test fixtures are scanned too.
const result = spawnSync("gitleaks", ["git", "--log-opts=HEAD", "--redact", "--no-banner", "."], {
  stdio: "inherit",
});
process.exit(result.status ?? 2);
