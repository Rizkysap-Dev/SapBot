import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Electron-builder `afterSign` hook for macOS notarization using Apple's built-in `xcrun notarytool`.
 * Skips gracefully during unsigned/local developer builds when Apple notarization env vars are absent.
 */
export default async function afterSign(context) {
  if (context.electronPlatformName !== "darwin") {
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!existsSync(appPath)) {
    return;
  }

  const keychainProfile = process.env.APPLE_KEYCHAIN_PROFILE?.trim();
  const appleId = process.env.APPLE_ID?.trim();
  const applePassword = process.env.APPLE_APP_SPECIFIC_PASSWORD?.trim();
  const teamId = process.env.APPLE_TEAM_ID?.trim();

  const hasProfile = Boolean(keychainProfile);
  const hasAppleIdCreds = Boolean(appleId && applePassword && teamId);

  if (!hasProfile && !hasAppleIdCreds) {
    console.log(
      "[notarize] Skipping macOS notarization (set APPLE_KEYCHAIN_PROFILE or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID to enable).",
    );
    return;
  }

  const zipPath = `${appPath}.notarize.zip`;
  try {
    console.log(`[notarize] Creating archive for ${appName}.app...`);
    await execFileAsync("ditto", ["-c", "-k", "--keepParent", appPath, zipPath]);

    const authArgs = hasProfile
      ? ["--keychain-profile", keychainProfile]
      : ["--apple-id", appleId, "--password", applePassword, "--team-id", teamId];

    console.log(`[notarize] Submitting ${appName}.app to Apple Notary Service...`);
    const { stdout, stderr } = await execFileAsync(
      "xcrun",
      ["notarytool", "submit", zipPath, ...authArgs, "--wait", "--output-format", "json"],
      {
        maxBuffer: 10 * 1024 * 1024,
      },
    );

    let parsed = null;
    try {
      parsed = JSON.parse(stdout || "{}");
    } catch {
      throw new Error(
        `[notarize] Unable to parse notarytool JSON output: ${stdout || stderr || "(empty output)"}`,
      );
    }

    if (parsed?.status !== "Accepted") {
      const submissionId = parsed?.id ? ` (id=${parsed.id})` : "";
      const detail = parsed?.message || stderr || stdout || "Unknown notarization failure";
      throw new Error(
        `[notarize] Apple Notary Service rejected ${appName}.app with status "${parsed?.status ?? "unknown"}"${submissionId}: ${detail}`,
      );
    }

    console.log(
      `[notarize] Accepted (id=${parsed.id ?? "n/a"}). Stapling notarization ticket to ${appName}.app...`,
    );
    await execFileAsync("xcrun", ["stapler", "staple", appPath]);
    console.log(`[notarize] Successfully notarized and stapled ${appName}.app`);
  } finally {
    await execFileAsync("rm", ["-f", zipPath]).catch(() => {});
  }
}
