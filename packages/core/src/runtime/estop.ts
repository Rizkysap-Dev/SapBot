import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EstopStatus } from "@sapbot/contracts";

interface EstopSentinelPayload {
  engagedAt: string;
  engagedBy: string;
  reason: string;
}

/**
 * Manages SapBot's global Emergency Stop (ESTOP) pause switch.
 * Uses a file sentinel (`<dataDir>/ESTOP`) when backed by disk (plus fail-closed
 * `lstatSync` checking on unexpected FS errors) or an in-memory state when using `:memory:`.
 */
export class EstopManager {
  readonly #filePath: string | null;
  #memoryState: EstopSentinelPayload | null = null;

  constructor(dataDir: string | null) {
    this.#filePath = dataDir && dataDir !== ":memory:" ? path.join(dataDir, "ESTOP") : null;
  }

  get filePath(): string | null {
    return this.#filePath;
  }

  isEngaged(): boolean {
    if (!this.#filePath) {
      return this.#memoryState !== null;
    }
    try {
      lstatSync(this.#filePath);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        return false;
      }
      // Fail closed on permission/IO errors when checking ESTOP sentinel.
      return true;
    }
  }

  getStatus(): EstopStatus {
    const engaged = this.isEngaged();
    if (!engaged) {
      return {
        engaged: false,
        engagedAt: null,
        engagedBy: null,
        reason: null,
        filePath: this.#filePath,
      };
    }

    if (!this.#filePath) {
      return {
        engaged: true,
        engagedAt: this.#memoryState?.engagedAt ?? null,
        engagedBy: this.#memoryState?.engagedBy ?? null,
        reason: this.#memoryState?.reason ?? null,
        filePath: null,
      };
    }

    try {
      const raw = readFileSync(this.#filePath, "utf8").trim();
      if (raw.startsWith("{")) {
        const parsed = JSON.parse(raw) as Partial<EstopSentinelPayload>;
        return {
          engaged: true,
          engagedAt: typeof parsed.engagedAt === "string" ? parsed.engagedAt : null,
          engagedBy: typeof parsed.engagedBy === "string" ? parsed.engagedBy : null,
          reason: typeof parsed.reason === "string" ? parsed.reason : null,
          filePath: this.#filePath,
        };
      }
      if (raw) {
        return {
          engaged: true,
          engagedAt: null,
          engagedBy: "sentinel-file",
          reason: raw.slice(0, 500),
          filePath: this.#filePath,
        };
      }
    } catch {
      // File may be empty or unreadable; still fail closed as engaged.
    }

    return {
      engaged: true,
      engagedAt: null,
      engagedBy: null,
      reason: "Emergency stop sentinel is present.",
      filePath: this.#filePath,
    };
  }

  engage(options?: { by?: string; reason?: string }): EstopStatus {
    const payload: EstopSentinelPayload = {
      engagedAt: new Date().toISOString(),
      engagedBy: options?.by?.trim() || "owner",
      reason: options?.reason?.trim() || "Emergency stop activated by owner.",
    };
    if (!this.#filePath) {
      this.#memoryState = payload;
      return this.getStatus();
    }
    mkdirSync(path.dirname(this.#filePath), { recursive: true });
    writeFileSync(this.#filePath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return this.getStatus();
  }

  release(): EstopStatus {
    this.#memoryState = null;
    if (this.#filePath) {
      try {
        rmSync(this.#filePath, { force: true });
      } catch {
        // Ignore missing sentinel; getStatus() will verify cleanly.
      }
    }
    return this.getStatus();
  }
}
