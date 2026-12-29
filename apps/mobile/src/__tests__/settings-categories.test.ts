import { describe, expect, it } from "bun:test";
import path from "node:path";
import {
  buildCategoryLiveSummary,
  filterSettingsCategories,
  SETTINGS_CATEGORIES,
  type SettingsLiveSummaryInput,
} from "../components/settings/settingsCategories";

const fixturePath = path.resolve(import.meta.dir, "../../test/settings-navigation.fixture.tsx");

function runScenario<T = Record<string, unknown>>(name: string): T {
  const proc = Bun.spawnSync([process.execPath, fixturePath, name], {
    cwd: path.resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
    env: { ...process.env, NODE_ENV: "test" },
  });
  const stdout = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString().trim();
  if (proc.exitCode !== 0) {
    throw new Error(
      `Scenario "${name}" failed (exit ${proc.exitCode}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
    );
  }
  const lastLine = stdout.split("\n").pop() ?? "";
  return JSON.parse(lastLine) as T;
}

function makeSummaryInput(overrides: Partial<SettingsLiveSummaryInput> = {}): SettingsLiveSummaryInput {
  return {
    language: "en",
    hostName: "Mac Studio",
    hostCount: 2,
    connectionState: "connected",
    authDevices: [],
    pinEnabled: false,
    adminPinConfigured: true,
    estopStatus: { engaged: false, reason: null, engagedAt: null, engagedBy: null },
    serverSettings: { securityComfortLevel: "comfortable" } as SettingsLiveSummaryInput["serverSettings"],
    themePreference: "dark",
    personalSettings: { voiceWakeWordEnabled: false } as SettingsLiveSummaryInput["personalSettings"],
    providers: [
      {
        id: "openai",
        displayName: "OpenAI",
        transport: "openai-api",
        available: true,
        configured: true,
        binaryPath: null,
        version: null,
        models: ["gpt-5"],
        note: null,
      },
      {
        id: "anthropic",
        displayName: "Anthropic",
        transport: "anthropic-api",
        available: false,
        configured: false,
        binaryPath: null,
        version: null,
        models: [],
        note: null,
      },
    ],
    usage: {
      totalTokens: 12_500,
      totalCostUsd: 0.42,
      totalTurns: 14,
    } as SettingsLiveSummaryInput["usage"],
    metrics: {
      cpuCores: 8,
      loadAvg1m: 0.85,
      usedMemoryPercent: 48,
      totalMemoryGb: 16,
      freeMemoryGb: 8.3,
    } as SettingsLiveSummaryInput["metrics"],
    ...overrides,
  };
}

describe("Mobile Settings Category Menu — catalog, search & live summaries", () => {
  it("defines all 6 compact settings categories in expected order with distinct icons", () => {
    expect(SETTINGS_CATEGORIES.map((c) => c.id)).toEqual([
      "host_devices",
      "security_pin",
      "appearance_voice",
      "providers_vault",
      "connectors_bridges",
      "meetings_audit",
    ]);
    const uniqueIcons = new Set(SETTINGS_CATEGORIES.map((c) => c.icon));
    expect(uniqueIcons.size).toBe(6);
  });

  it("filters categories accurately across English and Indonesian keywords", () => {
    expect(filterSettingsCategories("").map((m) => m.category.id)).toHaveLength(6);

    const faceId = filterSettingsCategories("Face ID");
    expect(faceId.map((m) => m.category.id)).toEqual(["security_pin"]);
    expect(faceId[0]?.matchedItems.some((item) => item.id === "app-pin")).toBe(true);

    const whatsapp = filterSettingsCategories("whatsapp");
    expect(whatsapp.map((m) => m.category.id)).toEqual(["connectors_bridges"]);
    expect(whatsapp[0]?.matchedItems.map((i) => i.id)).toContain("bridges-webhooks");

    const brankas = filterSettingsCategories("brankas");
    expect(brankas.map((m) => m.category.id)).toEqual(["providers_vault"]);

    const tema = filterSettingsCategories("tema");
    expect(tema.map((m) => m.category.id)).toEqual(["appearance_voice"]);

    const diagnostik = filterSettingsCategories("cpu");
    expect(diagnostik.map((m) => m.category.id)).toEqual(["meetings_audit"]);

    const pairing = filterSettingsCategories("pairing");
    expect(pairing.map((m) => m.category.id)).toEqual(["host_devices"]);

    expect(filterSettingsCategories("nonexistent-setting-xyz")).toEqual([]);
  });

  it("computes real-time status summaries and semantic tones for every category", () => {
    const base = makeSummaryInput();

    expect(buildCategoryLiveSummary("host_devices", base)).toEqual({
      text: "Mac Studio · Connected · 2 hosts",
      tone: "ok",
    });

    expect(
      buildCategoryLiveSummary(
        "host_devices",
        makeSummaryInput({
          authDevices: [{ id: "d1", status: "pending" } as SettingsLiveSummaryInput["authDevices"][number]],
        }),
      ),
    ).toEqual({
      text: "Mac Studio · Connected · 1 pending",
      tone: "warn",
    });

    expect(
      buildCategoryLiveSummary("host_devices", makeSummaryInput({ connectionState: "disconnected" })).tone,
    ).toBe("danger");

    expect(buildCategoryLiveSummary("security_pin", base)).toEqual({
      text: "Comfortable · Admin PIN Ready",
      tone: "ok",
    });

    expect(buildCategoryLiveSummary("security_pin", makeSummaryInput({ adminPinConfigured: false }))).toEqual(
      {
        text: "Admin PIN not configured",
        tone: "warn",
      },
    );

    expect(
      buildCategoryLiveSummary(
        "security_pin",
        makeSummaryInput({
          estopStatus: {
            engaged: true,
            reason: "Emergency",
            engagedAt: "2026-12-28T00:00:00Z",
            engagedBy: "owner",
          },
        }),
      ),
    ).toEqual({
      text: "ESTOP Active · Agents halted",
      tone: "danger",
    });

    expect(
      buildCategoryLiveSummary(
        "appearance_voice",
        makeSummaryInput({
          language: "id",
          themePreference: "light",
          personalSettings: { voiceWakeWordEnabled: true } as SettingsLiveSummaryInput["personalSettings"],
        }),
      ),
    ).toEqual({
      text: "Terang · Indonesia · Wake Word",
      tone: "neutral",
    });

    expect(buildCategoryLiveSummary("providers_vault", base)).toEqual({
      text: "1/2 active · 12.5K tok · $0.42",
      tone: "ok",
    });

    expect(buildCategoryLiveSummary("meetings_audit", base)).toEqual({
      text: "CPU 0.85 · RAM 48%",
      tone: "neutral",
    });

    expect(
      buildCategoryLiveSummary(
        "meetings_audit",
        makeSummaryInput({
          metrics: {
            cpuCores: 4,
            loadAvg1m: 3.1,
            usedMemoryPercent: 93,
            totalMemoryGb: 8,
            freeMemoryGb: 0.5,
          } as SettingsLiveSummaryInput["metrics"],
        }),
      ).tone,
    ).toBe("warn");
  });
});

describe("Mobile Settings Category Menu — navigation, search & isolation", () => {
  it("renders a compact 6-category menu on load and drills into focused category sections with a Back header", () => {
    const res = runScenario<{
      initial: { sections: unknown[]; texts: string[] };
      visited: Record<string, { sections: Array<{ name: string; sectionMode?: string }>; hasBack: boolean }>;
      returned: { sections: unknown[]; texts: string[]; scrollCalls: number };
    }>("category-navigation");

    // Root menu renders zero heavy section panels
    expect(res.initial.sections).toEqual([]);
    expect(res.initial.texts).toContain("Host & Devices");
    expect(res.initial.texts).toContain("Security & PIN");
    expect(res.initial.texts).toContain("Appearance & Voice");
    expect(res.initial.texts).toContain("AI Providers & Vault");
    expect(res.initial.texts).toContain("Connectors, MCP & Bridges");
    expect(res.initial.texts).toContain("Meetings & Audit Log");

    // Each category mounts only its scoped sections and shows Back to Settings
    expect(res.visited["Host & Devices"]).toEqual({
      hasBack: true,
      sections: [
        { name: "HostConnectionsSection", sectionMode: "connections" },
        { name: "DeviceApprovalSection" },
      ],
    });
    expect(res.visited["Security & PIN"]).toEqual({
      hasBack: true,
      sections: [
        { name: "HostTelemetryPolicySection", sectionMode: "security", openPinEditorSignal: 0 },
        { name: "EstopAndMeetingsSection", sectionMode: "estop" },
      ],
    });
    expect(res.visited["Appearance & Voice"]).toEqual({
      hasBack: true,
      sections: [
        { name: "AppSecuritySection", sectionMode: "theme" },
        { name: "HostConnectionsSection", sectionMode: "language" },
        { name: "BotStyleConfigSection" },
        { name: "VoiceHandsFreeSection" },
      ],
    });
    expect(res.visited["AI Providers & Vault"]).toEqual({
      hasBack: true,
      sections: [{ name: "ProvidersVaultSection" }, { name: "UsageSummarySection" }],
    });
    expect(res.visited["Connectors, MCP & Bridges"]).toEqual({
      hasBack: true,
      sections: [{ name: "McpConnectorsSection" }, { name: "BridgesWebhooksSection" }],
    });
    expect(res.visited["Meetings & Audit Log"]).toEqual({
      hasBack: true,
      sections: [
        { name: "EstopAndMeetingsSection", sectionMode: "meetings" },
        { name: "AuditLogSection" },
        { name: "ReadinessDiagnosticsCard" },
        { name: "HostTelemetryPolicySection", sectionMode: "diagnostics", openPinEditorSignal: 0 },
      ],
    });

    // Returning to root unmounts all category sections and scrolls back to top
    expect(res.returned.sections).toEqual([]);
    expect(res.returned.scrollCalls).toBeGreaterThanOrEqual(6);
  });

  it("filters categories live from the Search Settings box and recovers cleanly via Clear search", () => {
    const res = runScenario<{
      whatsappMatch: { texts: string[]; pressables: string[]; searchValue: string };
      emptyMatch: { texts: string[]; pressables: string[] };
      cleared: { texts: string[]; searchValue: string };
    }>("search-filter");

    expect(res.whatsappMatch.searchValue).toBe("whatsapp");
    expect(res.whatsappMatch.pressables).toContain("Connectors, MCP & Bridges");
    expect(res.whatsappMatch.pressables).not.toContain("Host & Devices");
    expect(res.whatsappMatch.texts.some((t) => t.includes("WhatsApp"))).toBe(true);

    expect(res.emptyMatch.texts.some((t) => t.includes('No settings match "xyznonexistent"'))).toBe(true);
    expect(res.emptyMatch.pressables).toContain("Clear search");

    expect(res.cleared.searchValue).toBe("");
    expect(res.cleared.texts).toContain("Host & Devices");
    expect(res.cleared.texts).toContain("Meetings & Audit Log");
  });

  it("opens Security & PIN with the Admin PIN editor signal when tapping the unconfigured PIN warning banner", () => {
    const res = runScenario<{
      initial: { texts: string[]; sections: unknown[] };
      afterTap: { sections: Array<{ name: string; sectionMode?: string; openPinEditorSignal?: number }> };
    }>("admin-pin-banner");

    expect(res.initial.texts).toContain("Remote Admin PIN Not Configured");
    expect(res.initial.sections).toEqual([]);
    expect(res.afterTap.sections).toContainEqual({
      name: "HostTelemetryPolicySection",
      sectionMode: "security",
      openPinEditorSignal: 1,
    });
  });

  it("resets active category and search query immediately when switching hosts", () => {
    const res = runScenario<{
      beforeSwitch: { sections: Array<{ name: string }> };
      afterSwitch: { sections: unknown[]; searchValue: string; texts: string[] };
    }>("host-switch-reset");

    expect(res.beforeSwitch.sections.map((s) => s.name)).toContain("ProvidersVaultSection");
    expect(res.afterSwitch.sections).toEqual([]);
    expect(res.afterSwitch.searchValue).toBe("");
    expect(res.afterSwitch.texts.some((t) => t.includes("VPS Prod"))).toBe(true);
  });

  it("clears active category and search query when the app locks", () => {
    const res = runScenario<{
      beforeLock: { sections: Array<{ name: string }> };
      afterLock: { sections: unknown[]; searchValue: string };
    }>("app-lock-reset");

    expect(res.beforeLock.sections.map((s) => s.name)).toContain("HostTelemetryPolicySection");
    expect(res.afterLock.sections).toEqual([]);
    expect(res.afterLock.searchValue).toBe("");
  });

  it("returns from a category detail view to root Settings on Android hardware back", () => {
    const res = runScenario<{
      insideCategory: { sections: Array<{ name: string }> };
      consumed: boolean;
      afterBack: { sections: unknown[] };
    }>("android-back");

    expect(res.insideCategory.sections.length).toBeGreaterThan(0);
    expect(res.consumed).toBe(true);
    expect(res.afterBack.sections).toEqual([]);
  });

  it("renders Indonesian category titles and ← Pengaturan back header in ID locale", () => {
    const res = runScenario<{
      rootId: { texts: string[] };
      detailId: { texts: string[]; pressables: string[] };
    }>("id-labels");

    expect(res.rootId.texts).toContain("Host & Perangkat");
    expect(res.rootId.texts).toContain("Keamanan & PIN");
    expect(res.rootId.texts).toContain("Tampilan & Suara");
    expect(res.rootId.texts).toContain("Provider AI & Brankas");
    expect(res.rootId.texts).toContain("Konektor, MCP & Bridge");
    expect(res.rootId.texts).toContain("Rapat & Log Audit");
    expect(res.detailId.texts).toContain("← Pengaturan");
    expect(res.detailId.pressables).toContain("Kembali ke Pengaturan");
  });

  it("SB-036: matches cross-order EN/ID queries for Mobile-present panels and excludes Desktop-only features", () => {
    const mobilePresent: ReadonlyArray<{ query: string; expectedCategory: string }> = [
      { query: "readiness", expectedCategory: "meetings_audit" },
      { query: "kesiapan", expectedCategory: "meetings_audit" },
      { query: "openai", expectedCategory: "providers_vault" },
      { query: "model openai", expectedCategory: "providers_vault" },
      { query: "openai model", expectedCategory: "providers_vault" },
      { query: "api key", expectedCategory: "providers_vault" },
      { query: "kunci api", expectedCategory: "providers_vault" },
      { query: "mcp", expectedCategory: "connectors_bridges" },
      { query: "telegram", expectedCategory: "connectors_bridges" },
      { query: "google drive", expectedCategory: "connectors_bridges" },
      { query: "drive google", expectedCategory: "connectors_bridges" },
    ];
    for (const { query, expectedCategory } of mobilePresent) {
      const hits = filterSettingsCategories(query);
      expect(hits.some((m) => m.category.id === expectedCategory)).toBe(true);
    }

    // Negative controls: Desktop-only settings panels must NOT be advertised inside Mobile Settings
    for (const desktopOnly of [
      "duckduckgo",
      "web search",
      "pencarian web",
      "backup",
      "cadangan",
      "kanban",
      "xyznonexistent",
    ]) {
      expect(filterSettingsCategories(desktopOnly)).toEqual([]);
    }
  });
});
