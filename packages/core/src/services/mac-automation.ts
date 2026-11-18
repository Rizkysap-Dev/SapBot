import { execFile } from "node:child_process";
import type { MacAutomationResult, MacAutomationTarget } from "@sapbot/contracts";

const APPLE_BUNDLE_IDS: Record<MacAutomationTarget, string> = {
  calendar: "com.apple.iCal",
  contacts: "com.apple.AddressBook",
  mail: "com.apple.mail",
  notes: "com.apple.Notes",
  reminders: "com.apple.reminders",
  messages: "com.apple.MobileSMS",
  safari: "com.apple.Safari",
};

function buildHarmlessAutomationProbe(bundleId: string): string {
  const targetApp = `application id "${bundleId}"`;
  return [
    `set wasRunning to ${targetApp} is running`,
    `tell ${targetApp} to count windows`,
    "if not wasRunning then",
    "try",
    `tell ${targetApp} to quit`,
    "end try",
    "end if",
  ].join("\n");
}

export async function requestMacAutomationAccess(
  targets: readonly MacAutomationTarget[],
): Promise<MacAutomationResult[]> {
  if (process.platform !== "darwin") {
    return targets.map((target) => ({ target, status: "failed" }));
  }

  const results: MacAutomationResult[] = [];
  for (const target of targets) {
    const bundleId = APPLE_BUNDLE_IDS[target];
    const result = await new Promise<MacAutomationResult>((resolve) => {
      execFile(
        "/usr/bin/osascript",
        ["-e", buildHarmlessAutomationProbe(bundleId)],
        { timeout: 60_000 },
        (err, _stdout, stderr) => {
          if (!err) {
            resolve({ target, status: "granted" });
            return;
          }
          if (stderr.includes("-1743")) {
            resolve({ target, status: "denied" });
            return;
          }
          resolve({ target, status: "failed" });
        },
      );
    });
    results.push(result);
  }
  return results;
}
