#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Resolves @sapbot/server external runtime dependencies against root catalog and
 * installed lockfile versions (omitting workspace packages and devDependencies),
 * so both Docker builds and release tarballs avoid Electron/mobile bloat.
 */
export function buildServerProductionPackageJson(rootDir) {
  const rootPkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const catalog = rootPkg.workspaces?.catalog ?? {};
  const serverPkg = JSON.parse(readFileSync(path.join(rootDir, "apps/server/package.json"), "utf8"));

  const outPkg = { ...serverPkg };
  delete outPkg.devDependencies;

  if (
    rootPkg.overrides &&
    typeof rootPkg.overrides === "object" &&
    Object.keys(rootPkg.overrides).length > 0
  ) {
    outPkg.overrides = { ...rootPkg.overrides };
  }

  if (outPkg.dependencies) {
    delete outPkg.dependencies["@sapbot/contracts"];
    delete outPkg.dependencies["@sapbot/core"];
    for (const [dep, declaredVer] of Object.entries(outPkg.dependencies)) {
      const exactInstalled = readInstalledExactVersion(rootDir, dep);
      if (exactInstalled) {
        outPkg.dependencies[dep] = exactInstalled;
        continue;
      }
      if (declaredVer === "catalog:") {
        const catalogVer = catalog[dep];
        if (!catalogVer) {
          throw new Error(`Missing catalog version for server dependency: ${dep}`);
        }
        outPkg.dependencies[dep] = catalogVer;
      }
    }
  }

  return outPkg;
}

function readInstalledExactVersion(rootDir, packageName) {
  const candidates = [
    path.join(rootDir, "apps/server/node_modules", packageName, "package.json"),
    path.join(rootDir, "node_modules", packageName, "package.json"),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, "utf8"));
      if (typeof parsed.version === "string" && parsed.version.length > 0) {
        return parsed.version;
      }
    } catch {
      // Ignore unreadable package manifest and continue fallback resolution
    }
  }
  return null;
}

/**
 * Transforms the monorepo docker-compose.yml into a self-contained bundle
 * docker-compose.yml (`context: .`, `dockerfile: Dockerfile`) for extracted release tarballs.
 */
export function rewriteComposeForStandaloneBundle(composeYaml) {
  const withLocalContext = composeYaml.replace("context: ../..", "context: .");
  const withStandaloneDockerfile = withLocalContext.replace(
    "dockerfile: apps/server/Dockerfile",
    "dockerfile: Dockerfile",
  );
  if (withStandaloneDockerfile === composeYaml) {
    throw new Error("Unexpected docker-compose.yml layout: failed to rewrite standalone build context.");
  }
  return withStandaloneDockerfile;
}

export function stageServerReleaseBundle(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? path.join(import.meta.dirname, ".."));
  const stageDir = path.resolve(options.stageDir ?? path.join(rootDir, "apps/server/release/sapbot-server"));
  const cleanStage = options.clean !== false;

  if (cleanStage) {
    rmSync(stageDir, { recursive: true, force: true });
  }
  mkdirSync(path.join(stageDir, "dist"), { recursive: true });

  cpSync(
    path.join(rootDir, "apps/server/dist/transfer-worker.mjs"),
    path.join(stageDir, "dist/transfer-worker.mjs"),
  );
  cpSync(path.join(rootDir, "apps/server/dist/index.mjs"), path.join(stageDir, "dist/index.mjs"));
  cpSync(path.join(rootDir, "apps/server/Dockerfile.bundle"), path.join(stageDir, "Dockerfile"));
  cpSync(path.join(rootDir, "apps/server/Caddyfile"), path.join(stageDir, "Caddyfile"));
  cpSync(path.join(rootDir, "apps/server/.env.example"), path.join(stageDir, ".env.example"));
  cpSync(path.join(rootDir, "apps/server/README.md"), path.join(stageDir, "README.md"));
  cpSync(path.join(rootDir, "apps/server/desktop"), path.join(stageDir, "desktop"), { recursive: true });
  cpSync(path.join(rootDir, "apps/server/scripts"), path.join(stageDir, "scripts"), { recursive: true });

  const cliSourcePath = path.join(rootDir, "bin/sapbot-cli.mjs");
  if (existsSync(cliSourcePath)) {
    mkdirSync(path.join(stageDir, "bin"), { recursive: true });
    cpSync(cliSourcePath, path.join(stageDir, "bin/sapbot-cli.mjs"));
  }

  const composeRaw = readFileSync(path.join(rootDir, "apps/server/docker-compose.yml"), "utf8");
  writeFileSync(path.join(stageDir, "docker-compose.yml"), rewriteComposeForStandaloneBundle(composeRaw));

  const prodPkg = buildServerProductionPackageJson(rootDir);
  writeFileSync(path.join(stageDir, "package.json"), `${JSON.stringify(prodPkg, null, 2)}\n`);

  cpSync(path.join(rootDir, "apps/server/production-lock.json"), path.join(stageDir, "package-lock.json"));

  return { stageDir, dependencies: Object.keys(prodPkg.dependencies ?? {}) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const manifestOutIdx = args.indexOf("--manifest-out");
  if (manifestOutIdx !== -1 && args[manifestOutIdx + 1]) {
    const outPath = path.resolve(args[manifestOutIdx + 1]);
    const rootDir = path.resolve(path.join(import.meta.dirname, ".."));
    mkdirSync(path.dirname(outPath), { recursive: true });
    const prodPkg = buildServerProductionPackageJson(rootDir);
    writeFileSync(outPath, `${JSON.stringify(prodPkg, null, 2)}\n`);
    console.log(`[stage-server-bundle] Wrote production manifest: ${outPath}`);
  } else {
    const stageIdx = args.indexOf("--stage-dir");
    const stageDir = stageIdx !== -1 ? args[stageIdx + 1] : undefined;
    const res = stageServerReleaseBundle({ stageDir });
    console.log(`[stage-server-bundle] Staged bundle in ${res.stageDir}`);
  }
}
