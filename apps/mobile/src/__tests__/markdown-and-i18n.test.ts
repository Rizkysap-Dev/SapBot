import { afterEach, describe, expect, it, mock } from "bun:test";
import type { AppLanguage } from "../i18n";
import {
  getSafeExternalUrl,
  parseInlineTokens,
  parseMarkdownBlocks,
  parseWorkspaceUrl,
} from "../utils/markdownParser";

const memStore = new Map<string, string>();
const mockPlatform = { OS: "ios" as "ios" | "android" | "web" };

mock.module("react-native", () => ({
  Platform: mockPlatform,
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => memStore.get(key) ?? null,
  setItemAsync: async (key: string, val: string) => {
    memStore.set(key, val);
  },
  deleteItemAsync: async (key: string) => {
    memStore.delete(key);
  },
}));

describe("Mobile i18n dictionary, persistence, and translator", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
    memStore.clear();
  });

  it("keeps complete key parity between id and en dictionaries with non-empty strings", async () => {
    const { MOBILE_DICTIONARIES } = await import("../i18n");
    const idKeys = Object.keys(MOBILE_DICTIONARIES.id).sort();
    const enKeys = Object.keys(MOBILE_DICTIONARIES.en).sort();
    expect(enKeys).toEqual(idKeys);
    expect(idKeys.length).toBeGreaterThan(100);

    for (const key of idKeys) {
      const k = key as keyof typeof MOBILE_DICTIONARIES.id;
      expect(typeof MOBILE_DICTIONARIES.id[k]).toBe("string");
      expect(MOBILE_DICTIONARIES.id[k].trim().length).toBeGreaterThan(0);
      expect(typeof MOBILE_DICTIONARIES.en[k]).toBe("string");
      expect(MOBILE_DICTIONARIES.en[k].trim().length).toBeGreaterThan(0);
    }
  });

  it("falls back to Indonesian by default and returns English when requested", async () => {
    const { getMobileStrings, MOBILE_DICTIONARIES } = await import("../i18n");
    expect(getMobileStrings(undefined)).toBe(MOBILE_DICTIONARIES.id);
    expect(getMobileStrings("id")).toBe(MOBILE_DICTIONARIES.id);
    expect(getMobileStrings("fr" as AppLanguage)).toBe(MOBILE_DICTIONARIES.id);
    expect(getMobileStrings("en")).toBe(MOBILE_DICTIONARIES.en);
  });

  it("interpolates single-brace and double-brace placeholders in t() for both languages", async () => {
    const { createMobileTranslator, interpolate } = await import("../i18n");
    const tId = createMobileTranslator("id");
    const tEn = createMobileTranslator("en");

    expect(tId("pendingApprovalBanner", { count: 3 })).toBe(
      "Persetujuan Agen Diperlukan (3) · Ketuk untuk buka",
    );
    expect(tEn("pendingApprovalBanner", { count: 3 })).toBe("Agent Approval Required (3) · Tap to open");

    expect(tId("settingsUsageRemaining", { pct: 42 })).toBe("42% tersisa");
    expect(tEn("settingsUsageRemaining", { pct: 42 })).toBe("42% left");

    expect(tId("Hello {name}", "Halo {name}", { name: "Adi" })).toBe("Halo Adi");
    expect(tEn("Hello {name}", "Halo {name}", { name: "Adi" })).toBe("Hello Adi");
    expect(tEn("settingsBotShapeRound")).toBe("Round*");
    expect(tId("settingsBotShapeRound")).toBe("Bulat*");
    expect(tEn("settingsBotShapeCloud")).toBe("Cloud");
    expect(tId("settingsBotShapeCloud")).toBe("Awan");
    expect(interpolate("Count: {{n}}, missing: {other}", { n: 7 })).toBe("Count: 7, missing: {other}");
  });

  it("persists preferred language in storage with 'id' default across native and web", async () => {
    const { MOBILE_LANGUAGE_STORAGE_KEY, readMobileLanguage, writeMobileLanguage } = await import(
      "../storage"
    );

    expect(await readMobileLanguage()).toBe("id");
    await writeMobileLanguage("en");
    expect(memStore.get(MOBILE_LANGUAGE_STORAGE_KEY)).toBe("en");
    expect(await readMobileLanguage()).toBe("en");

    mockPlatform.OS = "web";
    expect(await readMobileLanguage()).toBe("id");
    await writeMobileLanguage("en");
    expect(await readMobileLanguage()).toBe("en");
  });
});

describe("Mobile markdown parser & URL safety helpers", () => {
  it("parses unclosed streaming code fences immediately alongside closed fences", () => {
    const blocks = parseMarkdownBlocks("Intro\n```ts\nconst x = 1;\nconsole.log(x);");
    expect(blocks).toEqual([
      { type: "paragraph", text: "Intro" },
      { type: "code", language: "ts", code: "const x = 1;\nconsole.log(x);", isStreaming: true },
    ]);

    const closed = parseMarkdownBlocks("```python\nprint('ok')\n```");
    expect(closed).toEqual([{ type: "code", language: "python", code: "print('ok')", isStreaming: false }]);
  });

  it("parses tables, H4+ headings, horizontal rules, nested lists, and task checkboxes", () => {
    const md = [
      "#### Deep Section",
      "---",
      "- [ ] Unchecked task",
      "  - [x] Nested checked task",
      "- Top bullet",
      "  - Nested bullet",
      "1. First step",
      "  2. Nested step",
      "| Col A | Col B |",
      "| :--- | ---: |",
      "| 1 | 2 |",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toEqual([
      { type: "heading", level: 4, text: "Deep Section" },
      { type: "hr" },
      { type: "list_item", ordered: false, indent: 0, checked: false, text: "Unchecked task" },
      { type: "list_item", ordered: false, indent: 1, checked: true, text: "Nested checked task" },
      { type: "list_item", ordered: false, indent: 0, text: "Top bullet" },
      { type: "list_item", ordered: false, indent: 1, text: "Nested bullet" },
      { type: "list_item", ordered: true, marker: "1", indent: 0, text: "First step" },
      { type: "list_item", ordered: true, marker: "2", indent: 1, text: "Nested step" },
      { type: "table", headers: ["Col A", "Col B"], rows: [["1", "2"]] },
    ]);
  });

  it("parses strikethrough, balanced-parenthesis URLs, images, and workspace: links", () => {
    const line =
      "See ~~old~~ **~~both~~**, [Wiki](https://en.wikipedia.org/wiki/Function_(mathematics)), ![Logo](https://cdn.example.com/logo_(v2).png), and [notes.md](workspace:docs/notes.md)";
    const tokens = parseInlineTokens(line);

    expect(tokens).toEqual([
      { type: "text", text: "See " },
      { type: "strikethrough", children: [{ type: "text", text: "old" }] },
      { type: "text", text: " " },
      {
        type: "bold",
        children: [{ type: "strikethrough", children: [{ type: "text", text: "both" }] }],
      },
      { type: "text", text: ", " },
      {
        type: "link",
        label: "Wiki",
        url: "https://en.wikipedia.org/wiki/Function_(mathematics)",
        safeUrl: "https://en.wikipedia.org/wiki/Function_(mathematics)",
        workspacePath: null,
      },
      { type: "text", text: ", " },
      {
        type: "image",
        alt: "Logo",
        url: "https://cdn.example.com/logo_(v2).png",
        safeUrl: "https://cdn.example.com/logo_(v2).png",
      },
      { type: "text", text: ", and " },
      {
        type: "link",
        label: "notes.md",
        url: "workspace:docs/notes.md",
        safeUrl: null,
        workspacePath: "docs/notes.md",
      },
    ]);
  });

  it("keeps snake_case identifiers plain while still italicizing _word_ boundaries", () => {
    expect(parseInlineTokens("var snake_case_name and _em_.")).toEqual([
      { type: "text", text: "var snake_case_name and " },
      { type: "italic", children: [{ type: "text", text: "em" }] },
      { type: "text", text: "." },
    ]);
  });

  it("rejects javascript:, data:, file:, and traversal workspace: URLs", () => {
    expect(getSafeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(getSafeExternalUrl("DATA:text/html,<script>alert(1)</script>")).toBeNull();
    expect(getSafeExternalUrl("vbscript:msgbox(1)")).toBeNull();
    expect(getSafeExternalUrl("file:///etc/passwd")).toBeNull();
    expect(getSafeExternalUrl("https://example.com/path_(ok)?q=1")).toBe("https://example.com/path_(ok)?q=1");

    expect(parseWorkspaceUrl("workspace:./notes/todo.md")).toBe("notes/todo.md");
    expect(parseWorkspaceUrl("workspace:../secrets.txt")).toBeNull();
    expect(parseWorkspaceUrl("workspace:")).toBeNull();

    const xssTokens = parseInlineTokens(
      "[click](javascript:alert(1)) ![bad](data:image/svg+xml,<svg/onload=alert(1)>)",
    );
    expect(xssTokens).toEqual([
      {
        type: "link",
        label: "click",
        url: "javascript:alert(1)",
        safeUrl: null,
        workspacePath: null,
      },
      { type: "text", text: " " },
      {
        type: "image",
        alt: "bad",
        url: "data:image/svg+xml,<svg/onload=alert(1)>",
        safeUrl: null,
      },
    ]);
  });

  it("supports safe raster/workspace/media inline images and parses Mermaid flowchart & sequence diagrams", async () => {
    const { getSafeImageUrl, parseInlineTokens } = await import("../utils/markdownParser");
    const { parseMermaidDiagram } = await import("../utils/mermaidParser");

    expect(getSafeImageUrl("workspace:charts/out.png")).toEqual({
      safeUrl: null,
      workspacePath: "charts/out.png",
      mediaPath: null,
    });
    expect(getSafeImageUrl("sapbot-media:img_123.webp")).toEqual({
      safeUrl: null,
      workspacePath: null,
      mediaPath: "img_123.webp",
    });
    expect(getSafeImageUrl("data:image/png;base64,iVBORw0KGgo=").safeUrl).toBe(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(getSafeImageUrl("https://example.com/diagram.svg").safeUrl).toBeNull();

    const wsTokens = parseInlineTokens("![chart](workspace:charts/out.png)");
    expect(wsTokens).toEqual([
      {
        type: "image",
        alt: "chart",
        url: "workspace:charts/out.png",
        safeUrl: null,
        workspacePath: "charts/out.png",
      },
    ]);

    const flow = parseMermaidDiagram("flowchart TD\nA[Start] --> B[Done]");
    expect(flow.kind).toBe("flowchart");
    if (flow.kind === "flowchart") {
      expect(flow.nodes.length).toBe(2);
      expect(flow.edges.length).toBe(1);
    }

    const seq = parseMermaidDiagram("sequenceDiagram\nUser->>Bot: Hello\nBot-->>User: Hi");
    expect(seq.kind).toBe("sequence");
    if (seq.kind === "sequence") {
      expect(seq.participants).toEqual(["User", "Bot"]);
      expect(seq.messages.length).toBe(2);
    }

    expect(parseMermaidDiagram('pie\n"A": 50').kind).toBe("unsupported");

    const fileLinkTokens = parseInlineTokens(
      "Open [report.md](file:///data/sapbot/Agents/a/report.md) or [notes.md](notes.md).",
    );
    const links = fileLinkTokens.filter((tok) => tok.type === "link");
    expect(links.length).toBe(2);
    expect(links[0]?.workspacePath).toBe("/data/sapbot/Agents/a/report.md");
    expect(links[1]?.workspacePath).toBe("notes.md");
    expect(getSafeImageUrl("file:///tmp/x.png").safeUrl).toBeNull();
  });

  it("provides localized loading and routines attention banner strings and high-contrast subtle token", async () => {
    const { createMobileTranslator } = await import("../i18n");
    const { HORIZON } = await import("../theme");
    const tId = createMobileTranslator("id");
    const tEn = createMobileTranslator("en");

    expect(tId("chatLoadingMessages")).toBe("Memuat pesan...");
    expect(tEn("chatLoadingMessages")).toBe("Loading messages...");

    const bannerEn = tEn("hubRoutinesAttentionBanner", {
      failing: 1,
      workflows: 2,
      waits: 0,
      deliveries: 3,
    });
    const bannerId = tId("hubRoutinesAttentionBanner", {
      failing: 1,
      workflows: 2,
      waits: 0,
      deliveries: 3,
    });
    expect(bannerEn).toContain("1 failing routine(s)");
    expect(bannerEn).toContain("2 interrupted/failed workflow(s)");
    expect(bannerId).toContain("1 rutinitas gagal");
    expect(HORIZON.textSubtle).toBe("#868891");
  });
});
