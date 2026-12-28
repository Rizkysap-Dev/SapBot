import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import { clearCommandVersionCache, readCommandVersion } from "./providers/cli-discovery.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";

const tempDirs: string[] = [];

afterEach(async () => {
  clearCommandVersionCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("CLI version cache and provider availability coalescing", () => {
  it("coalesces concurrent readCommandVersion calls and caches version across repeated reads", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-cli-ver-cache-"));
    tempDirs.push(dir);
    const counterPath = path.join(dir, "count.txt");
    const scriptPath = path.join(dir, "fake-cli.mjs");

    await writeFile(counterPath, "0", "utf8");
    await writeFile(
      scriptPath,
      `#!${process.execPath}
import { readFileSync, writeFileSync } from "node:fs";
const count = Number(readFileSync(${JSON.stringify(counterPath)}, "utf8")) + 1;
writeFileSync(${JSON.stringify(counterPath)}, String(count), "utf8");
setTimeout(() => {
  console.log("fake-cli 1.2.3 (run " + count + ")");
}, 60);
`,
      "utf8",
    );
    await chmod(scriptPath, 0o755);

    const concurrent = await Promise.all(
      Array.from({ length: 8 }, () => readCommandVersion(scriptPath, ["--version"])),
    );
    for (const value of concurrent) {
      assert.equal(value, "fake-cli 1.2.3 (run 1)");
    }
    assert.equal(Number(await readFile(counterPath, "utf8")), 1);

    const cached = await readCommandVersion(scriptPath, ["--version"]);
    assert.equal(cached, "fake-cli 1.2.3 (run 1)");
    assert.equal(Number(await readFile(counterPath, "utf8")), 1);

    const refreshed = await readCommandVersion(scriptPath, ["--version"], 3500, { forceRefresh: true });
    assert.equal(refreshed, "fake-cli 1.2.3 (run 2)");
    assert.equal(Number(await readFile(counterPath, "utf8")), 2);

    clearCommandVersionCache();
    const afterClear = await readCommandVersion(scriptPath, ["--version"]);
    assert.equal(afterClear, "fake-cli 1.2.3 (run 3)");
    assert.equal(Number(await readFile(counterPath, "utf8")), 3);
  });

  it("coalesces concurrent ProviderRegistry.listAvailability calls for identical inputs", async () => {
    let availabilityCalls = 0;
    const stubDriver: ProviderDriver = {
      id: "stub",
      async *runTurn(_descriptor: ProviderDescriptor, _input: TurnInput): AsyncIterable<TurnEvent> {
        yield { type: "text-delta", text: "" };
      },
      async checkAvailability(descriptor: ProviderDescriptor): Promise<ProviderAvailability> {
        availabilityCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: "1.0.0",
          models: [descriptor.defaultModel],
          note: "ok",
        };
      },
    };

    const registry = new ProviderRegistry();
    registry.getDriver = () => stubDriver;

    const results = await Promise.all([
      registry.listAvailability(() => null),
      registry.listAvailability(() => null),
      registry.listAvailability(() => null),
      registry.listAvailability(() => null),
    ]);

    assert.equal(results.length, 4);
    assert.equal(results[0]?.length, results[3]?.length);
    const singlePassCount = results[0]?.length ?? 0;
    assert.ok(singlePassCount > 0);
    assert.equal(availabilityCalls, singlePassCount);

    await registry.listAvailability(() => null, { forceRefresh: true });
    assert.equal(availabilityCalls, singlePassCount * 2);
  });
});
