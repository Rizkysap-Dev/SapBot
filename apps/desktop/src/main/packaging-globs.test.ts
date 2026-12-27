import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createPackageWithOptions, extractFile } from "@electron/asar";

it("keeps builder exclusions and ASAR unpack patterns compatible with their respective glob APIs", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "desktop-globs-"));
  try {
    const source = path.join(root, "out");
    mkdirSync(source);
    writeFileSync(path.join(source, "main.js"), "main");
    writeFileSync(path.join(source, "helper.node"), "native");
    const builder = createRequire(createRequire(import.meta.url).resolve("electron-builder"));
    const { FileMatcher } = builder("app-builder-lib/out/fileMatcher");
    const matcher = new FileMatcher(root, root, (pattern: string) => pattern, ["out/**/*", "!**/*.test.*"]);
    const accepts = matcher.createFilter();
    const file = { isDirectory: () => false };
    assert.ok(accepts(path.join(source, "main.js"), file));
    assert.ok(!accepts(path.join(source, "main.test.js"), file));

    const archive = path.join(root, "app.asar");
    await createPackageWithOptions(source, archive, { unpack: "*.node" });
    assert.equal(extractFile(archive, "main.js").toString(), "main");
    assert.equal(readFileSync(path.join(`${archive}.unpacked`, "helper.node"), "utf8"), "native");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
