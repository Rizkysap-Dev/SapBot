import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  A2ATaskManager,
  buildA2AAgentCard,
  computePcm16Rms,
  resolveLocalDateParts,
  splitIncrementalSpeechSentences,
  UserPluginLoader,
} from "../packages/core/src/index.js";

interface EvalDatasetCase {
  id: string;
  suite: "a2a" | "voice" | "brief" | "plugins";
  description: string;
  input: Record<string, unknown>;
  expect: Record<string, unknown>;
}

interface EvalCaseOutcome {
  id: string;
  suite: string;
  passed: boolean;
  detail: string;
}

function makePcm16(amplitude: number, samples = 320): Uint8Array {
  const buf = new Uint8Array(samples * 2);
  const view = new DataView(buf.buffer);
  const intAmp = Math.round(Math.max(-1, Math.min(1, amplitude)) * 32767);
  for (let i = 0; i < samples; i += 1) {
    view.setInt16(i * 2, i % 2 === 0 ? intAmp : -intAmp, true);
  }
  return buf;
}

async function runEvalCase(tc: EvalDatasetCase): Promise<EvalCaseOutcome> {
  try {
    if (tc.suite === "a2a") {
      if (typeof tc.input.hostName === "string") {
        const card = buildA2AAgentCard({
          hostName: tc.input.hostName,
          baseUrl: String(tc.input.baseUrl ?? "http://127.0.0.1:4820"),
          version: String(tc.input.version ?? "0.8.0"),
          agents: [],
        });
        const ok =
          card.protocolVersion === tc.expect.protocolVersion &&
          card.authentication.schemes.includes(String(tc.expect.scheme));
        return {
          id: tc.id,
          suite: tc.suite,
          passed: ok,
          detail: ok ? "Agent card valid" : `Unexpected card: ${JSON.stringify(card)}`,
        };
      }
      const mgr = new A2ATaskManager({
        getAgentCard: () =>
          buildA2AAgentCard({
            hostName: "Eval",
            baseUrl: "http://127.0.0.1:4820",
            version: "0.8.0",
            agents: [],
          }),
        listAgents: () => [],
        isEstopEngaged: () => false,
      });
      const resp = await mgr.handleJsonRpc(tc.input);
      const ok = resp.error?.code === tc.expect.errorCode;
      return {
        id: tc.id,
        suite: tc.suite,
        passed: ok,
        detail: ok ? `Returned expected JSON-RPC error ${resp.error?.code}` : JSON.stringify(resp),
      };
    }

    if (tc.suite === "voice") {
      if (typeof tc.input.amplitude === "number") {
        const rms = computePcm16Rms(makePcm16(tc.input.amplitude));
        const maxRms = typeof tc.expect.maxRms === "number" ? tc.expect.maxRms : Number.POSITIVE_INFINITY;
        const minRms = typeof tc.expect.minRms === "number" ? tc.expect.minRms : Number.NEGATIVE_INFINITY;
        const ok = rms <= maxRms && rms >= minRms;
        return { id: tc.id, suite: tc.suite, passed: ok, detail: `rms=${rms.toFixed(4)}` };
      }
      const split = splitIncrementalSpeechSentences(String(tc.input.text ?? ""));
      const ok = split.readySentences[0] === tc.expect.firstSentence;
      return {
        id: tc.id,
        suite: tc.suite,
        passed: ok,
        detail: ok ? `first="${split.readySentences[0]}"` : JSON.stringify(split),
      };
    }

    if (tc.suite === "brief") {
      const parts = resolveLocalDateParts(new Date(String(tc.input.iso)), String(tc.input.timezone ?? "UTC"));
      const ok =
        parts.dateKey === tc.expect.dateKey &&
        parts.hour === tc.expect.hour &&
        parts.minute === tc.expect.minute;
      return { id: tc.id, suite: tc.suite, passed: ok, detail: JSON.stringify(parts) };
    }

    if (tc.suite === "plugins") {
      const tmp = mkdtempSync(path.join(os.tmpdir(), "sapbot-eval-plugin-"));
      try {
        const pDir = path.join(tmp, "bad-plugin");
        mkdirSync(pDir, { recursive: true });
        writeFileSync(
          path.join(pDir, "sapbot-plugin.json"),
          JSON.stringify({
            id: "bad-plugin",
            name: "Bad Plugin",
            skills: [String(tc.input.skillPath ?? "../../etc/passwd")],
          }),
        );
        const loader = new UserPluginLoader(tmp);
        const snap = loader.reload();
        const rejected = snap.plugins.length === 0 && snap.errors.length === 1;
        const ok = rejected === Boolean(tc.expect.rejected);
        return {
          id: tc.id,
          suite: tc.suite,
          passed: ok,
          detail: rejected ? "Blocked path traversal" : JSON.stringify(snap),
        };
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }

    return { id: tc.id, suite: tc.suite, passed: false, detail: `Unknown suite: ${tc.suite}` };
  } catch (err) {
    return {
      id: tc.id,
      suite: tc.suite,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const datasetsDir = path.join(repoRoot, "evals", "datasets");
  const files = readdirSync(datasetsDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();

  if (files.length === 0) {
    console.error("No eval dataset .jsonl files found in evals/datasets/");
    process.exit(1);
  }

  const outcomes: EvalCaseOutcome[] = [];
  for (const file of files) {
    const lines = readFileSync(path.join(datasetsDir, file), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"));
    for (const line of lines) {
      const tc = JSON.parse(line) as EvalDatasetCase;
      outcomes.push(await runEvalCase(tc));
    }
  }

  const passedCount = outcomes.filter((o) => o.passed).length;
  const passRate = outcomes.length > 0 ? passedCount / outcomes.length : 0;

  for (const o of outcomes) {
    console.log(`${o.passed ? "✓" : "✗"} [${o.suite}] ${o.id} — ${o.detail}`);
  }
  console.log(
    `\nEval Dataset Gate: ${passedCount}/${outcomes.length} passed (${(passRate * 100).toFixed(1)}%) across ${files.length} dataset file(s).`,
  );

  if (passedCount !== outcomes.length) {
    process.exit(1);
  }
}

void main();
