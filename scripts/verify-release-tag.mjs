#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Validates that a release git tag (e.g. `v0.3.7`) matches root + workspace
 * package.json versions and has a matching section in CHANGELOG.md.
 */
export function verifyReleaseTag(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? path.join(import.meta.dirname, ".."));
  const rawTag = String(options.tag ?? process.env.GITHUB_REF_NAME ?? process.env.GITHUB_REF ?? "").trim();

  if (!rawTag) {
    throw new Error("Missing release tag (set --tag or GITHUB_REF_NAME / GITHUB_REF).");
  }

  const normalizedTag = rawTag.replace(/^refs\/tags\//, "");
  if (!normalizedTag.startsWith("v") || normalizedTag.length < 2) {
    throw new Error(
      `Invalid release tag "${normalizedTag}": expected a tag starting with "v" (e.g. v0.3.7).`,
    );
  }
  const tagVersion = normalizedTag.slice(1);

  const rootPkgPath = path.join(rootDir, "package.json");
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, "utf8"));
  if (rootPkg.version !== tagVersion) {
    throw new Error(
      `Release tag ${normalizedTag} (${tagVersion}) does not match root package.json version (${rootPkg.version}).`,
    );
  }

  const manifestPaths = [rootPkgPath];
  for (const group of ["packages", "apps"]) {
    const groupDir = path.join(rootDir, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgPath = path.join(groupDir, entry.name, "package.json");
      if (existsSync(pkgPath)) {
        manifestPaths.push(pkgPath);
      }
    }
  }

  for (const pkgPath of manifestPaths) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (pkg.version !== tagVersion) {
      const rel = path.relative(rootDir, pkgPath);
      throw new Error(
        `Version mismatch in ${rel}: expected ${tagVersion} for tag ${normalizedTag}, found ${pkg.version}.`,
      );
    }
  }

  const changelogPath = path.join(rootDir, "CHANGELOG.md");
  if (!existsSync(changelogPath)) {
    throw new Error(`Missing CHANGELOG.md at ${changelogPath}.`);
  }
  const changelog = readFileSync(changelogPath, "utf8");
  const escapedVersion = tagVersion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const versionHeadingRe = new RegExp(`^##\\s+\\[${escapedVersion}\\]`, "m");
  if (!versionHeadingRe.test(changelog)) {
    throw new Error(`CHANGELOG.md does not contain a heading section "## [${tagVersion}]".`);
  }

  const migrations = path.join(rootDir, "packages/core/src/storage/migrations.ts");
  if (existsSync(migrations)) {
    const versions = Array.from(
      readFileSync(migrations, "utf8").matchAll(/^\s*version:\s*(\d+),/gm),
      (match) => Number(match[1]),
    );
    const latest = Math.max(...versions);
    const architecturePath = path.join(rootDir, "docs/ARCHITECTURE.md");
    const checklistPath = path.join(rootDir, "docs/release-checklist.md");
    const architecture = existsSync(architecturePath) ? readFileSync(architecturePath, "utf8") : "";
    const checklist = existsSync(checklistPath) ? readFileSync(checklistPath, "utf8") : "";
    const archMigrationRangeRe = new RegExp(`\`v1\`\\s*[–-]\\s*\`v${latest}\``);
    if (
      !Number.isInteger(latest) ||
      (architecture && !archMigrationRangeRe.test(architecture)) ||
      (checklist && !checklist.includes(`latest migration (\`v${latest}\`)`))
    ) {
      throw new Error(
        `Update docs/ARCHITECTURE.md (\`v1\`–\`v${latest}\`) and docs/release-checklist.md (latest migration (\`v${latest}\`)) for database migration v${latest}.`,
      );
    }

    const readmePath = path.join(rootDir, "README.md");
    if (existsSync(readmePath)) {
      const readme = readFileSync(readmePath, "utf8");
      const readmeReleaseBadge = `Release-v${tagVersion}-`;
      const readmeSchemaRangeRe = new RegExp(`\`v1\`\\s*[–-]\\s*\`v${latest}\``);
      if (readme.includes("img.shields.io/badge/Release-v") && !readme.includes(readmeReleaseBadge)) {
        throw new Error(`README.md release badge does not match ${normalizedTag} (${readmeReleaseBadge}).`);
      }
      if (readme.includes("WAL DB `v1`") && !readmeSchemaRangeRe.test(readme)) {
        throw new Error(`README.md schema range does not match database migration v${latest}.`);
      }
    }
  }

  const mobileAppJsonPath = path.join(rootDir, "apps/mobile/app.json");
  if (existsSync(mobileAppJsonPath)) {
    const appJson = JSON.parse(readFileSync(mobileAppJsonPath, "utf8"));
    if (appJson?.expo?.version && appJson.expo.version !== tagVersion) {
      throw new Error(
        `Version mismatch in apps/mobile/app.json expo.version: expected ${tagVersion} for tag ${normalizedTag}, found ${appJson.expo.version}.`,
      );
    }
  }

  const composePath = path.join(rootDir, "apps/server/docker-compose.yml");
  if (existsSync(composePath)) {
    const composeRaw = readFileSync(composePath, "utf8");
    const tagDefaultMatch = /\$\{SAPBOT_IMAGE_TAG:-([^}]+)\}/.exec(composeRaw);
    if (tagDefaultMatch?.[1] && tagDefaultMatch[1] !== tagVersion) {
      throw new Error(
        `Version mismatch in apps/server/docker-compose.yml SAPBOT_IMAGE_TAG default: expected ${tagVersion}, found ${tagDefaultMatch[1]}.`,
      );
    }
  }

  const envExamplePath = path.join(rootDir, "apps/server/.env.example");
  if (existsSync(envExamplePath)) {
    const envRaw = readFileSync(envExamplePath, "utf8");
    const envTagMatch = /^SAPBOT_IMAGE_TAG=([^\s#]+)/m.exec(envRaw);
    if (envTagMatch?.[1] && envTagMatch[1] !== tagVersion) {
      throw new Error(
        `Version mismatch in apps/server/.env.example SAPBOT_IMAGE_TAG: expected ${tagVersion}, found ${envTagMatch[1]}.`,
      );
    }
  }

  const versionConstantChecks = [
    {
      relPath: "apps/server/src/bootstrap.ts",
      symbol: "SERVER_VERSION",
      re: /export const SERVER_VERSION\s*=\s*"([^"]+)"/,
    },
    {
      relPath: "apps/desktop/src/shared/pairing-diagnostics.ts",
      symbol: "DESKTOP_CLIENT_VERSION",
      re: /export const DESKTOP_CLIENT_VERSION\s*=\s*"([^"]+)"/,
    },
    {
      relPath: "apps/mobile/src/pairingDiagnostics.ts",
      symbol: "MOBILE_CLIENT_VERSION",
      re: /export const MOBILE_CLIENT_VERSION\s*=\s*"([^"]+)"/,
    },
    {
      relPath: "bin/sapbot-cli.mjs",
      symbol: "CLI_VERSION",
      re: /const CLI_VERSION\s*=\s*"([^"]+)"/,
    },
  ];
  for (const check of versionConstantChecks) {
    const fullPath = path.join(rootDir, check.relPath);
    if (!existsSync(fullPath)) continue;
    const raw = readFileSync(fullPath, "utf8");
    const match = check.re.exec(raw);
    if (!match?.[1] || match[1] !== tagVersion) {
      throw new Error(
        `Version mismatch in ${check.relPath} ${check.symbol}: expected ${tagVersion} for tag ${normalizedTag}, found ${match?.[1] ?? "<missing>"}.`,
      );
    }
  }

  return { tag: normalizedTag, version: tagVersion, checkedPackages: manifestPaths.length };
}

function parseCliTag(argv) {
  const idx = argv.indexOf("--tag");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}

if (import.meta.main) {
  const result = verifyReleaseTag({ tag: parseCliTag(process.argv.slice(2)) });
  console.log(
    `[verify-release-tag] PASS: ${result.tag} matches ${result.checkedPackages} package manifests and CHANGELOG.md [${result.version}].`,
  );
}
