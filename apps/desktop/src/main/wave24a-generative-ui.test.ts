import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buildMcpAppSandboxedSrcDoc, parseA2UiSpec, parseMcpAppBlock } from "../shared/generative-ui.js";

const DESKTOP_SRC = path.resolve(import.meta.dirname, "..");

describe("Wave 24A — Interactive Generative UI (A2UI + Sandboxed MCP Apps ui://)", () => {
  it("24A-2: parses valid A2UI declarative cards, metrics, forms, checklists, tables, and rejects malformed JSON", () => {
    const spec = parseA2UiSpec(
      JSON.stringify({
        kind: "form",
        title: "Deploy Release",
        subtitle: "Confirm release parameters",
        badge: "Ops",
        metrics: [
          { label: "Tests", value: "904/904", tone: "positive" },
          { label: "Cost", value: 12.5, delta: "-8%" },
        ],
        fields: [
          { name: "env", label: "Environment", type: "select", options: ["staging", "production"] },
          { name: "notes", label: "Release notes", type: "textarea", required: true },
        ],
        items: [{ id: "c1", label: "Backup database", checked: true }, "Verify healthcheck"],
        columns: ["Service", "Status"],
        rows: [["server", "ready"]],
        actions: [{ id: "deploy", label: "Deploy Now", style: "primary" }],
      }),
    );
    assert.ok(spec);
    assert.equal(spec.kind, "form");
    assert.equal(spec.title, "Deploy Release");
    assert.equal(spec.metrics.length, 2);
    assert.equal(spec.fields.length, 2);
    assert.equal(spec.items.length, 2);
    assert.equal(spec.rows[0]?.[0], "server");
    assert.equal(spec.actions[0]?.style, "primary");

    assert.equal(parseA2UiSpec("not json"), null);
    assert.equal(parseA2UiSpec(JSON.stringify({ kind: "card" })), null);
  });

  it("24A-3: strictly validates MCP Apps ui:// URIs and wraps HTML in zero-network CSP sandbox", () => {
    const valid = parseMcpAppBlock(
      JSON.stringify({
        uri: "ui://analytics/dashboard-v1",
        serverId: "mcp-1",
        title: "Analytics Widget",
        height: 400,
        html: "<h1>Hello MCP App</h1>",
      }),
    );
    assert.ok(valid);
    assert.equal(valid.uri, "ui://analytics/dashboard-v1");
    assert.equal(valid.height, 400);

    // Reject non-ui:// schemes (XSS / SSRF prevention)
    assert.equal(parseMcpAppBlock(JSON.stringify({ uri: "https://evil.example/app" })), null);
    assert.equal(parseMcpAppBlock(JSON.stringify({ uri: "javascript:alert(1)" })), null);

    const srcDoc = buildMcpAppSandboxedSrcDoc("<div>Widget</div>", false);
    assert.match(srcDoc, /default-src 'none'/);
    assert.match(srcDoc, /window\.sapbotApp/);
    assert.match(srcDoc, /sapbot-mcp-app-action/);
  });

  it("24A-4: wires A2UiBlock & sandboxed McpAppUiBlock into MarkdownBody without allow-same-origin and adds Time-Travel UI to MemoryGraphPanel", () => {
    const genUiSrc = readFileSync(
      path.join(DESKTOP_SRC, "renderer/src/components/GenerativeUiBlock.tsx"),
      "utf8",
    );
    assert.match(genUiSrc, /sandbox="allow-scripts"/);
    assert.doesNotMatch(genUiSrc, /allow-same-origin/);
    assert.match(genUiSrc, /referrerPolicy="no-referrer"/);

    const mdSrc = readFileSync(path.join(DESKTOP_SRC, "renderer/src/components/MarkdownBody.tsx"), "utf8");
    assert.match(mdSrc, /lowerLang === "a2ui"/);
    assert.match(mdSrc, /lowerLang === "mcp-app"/);

    const graphSrc = readFileSync(
      path.join(DESKTOP_SRC, "renderer/src/components/MemoryGraphPanel.tsx"),
      "utf8",
    );
    assert.match(graphSrc, /includeSuperseded/);
    assert.match(graphSrc, /type="datetime-local"/);
    assert.match(graphSrc, /edge\.kind === "supersedes"/);
  });
});
