import type { Agent, EvalSuiteReport, PromptModelComparisonResult } from "@sapbot/contracts";
import { CheckCircle2, FlaskConical, Play, Plus, Trash2, XCircle } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

interface EvalSuitePanelProps {
  agents: Agent[];
  onFlash: (msg: string) => void;
}

interface CandidateDraft {
  id: string;
  label: string;
  agentId: string;
  overrideModel: string;
}

export function EvalSuitePanel({ agents, onFlash }: EvalSuitePanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [runningOffline, setRunningOffline] = useState(false);
  const [offlineReport, setOfflineReport] = useState<EvalSuiteReport | null>(null);

  const [prompt, setPrompt] = useState("");
  const [candidates, setCandidates] = useState<CandidateDraft[]>(() => [
    { id: "c-1", label: "Candidate A", agentId: agents[0]?.id ?? "", overrideModel: "" },
    {
      id: "c-2",
      label: "Candidate B",
      agentId: agents[1]?.id ?? agents[0]?.id ?? "",
      overrideModel: "",
    },
  ]);
  const [runningCompare, setRunningCompare] = useState(false);
  const [compareResult, setCompareResult] = useState<PromptModelComparisonResult | null>(null);

  useEffect(() => {
    if (agents.length > 0) {
      setCandidates((prev) =>
        prev.map((c, idx) => (c.agentId ? c : { ...c, agentId: agents[idx]?.id ?? agents[0]?.id ?? "" })),
      );
    }
  }, [agents]);

  const handleRunOffline = async () => {
    setRunningOffline(true);
    try {
      const report = await window.sapbot.runOfflineEvalSuite();
      setOfflineReport(report);
      onFlash(
        report.passed
          ? t(
              `Offline eval passed (${report.summary.passedSuites}/${report.summary.totalSuites}).`,
              `Eval offline lulus (${report.summary.passedSuites}/${report.summary.totalSuites}).`,
            )
          : t("Some offline eval checks failed.", "Beberapa pengecekan eval offline gagal."),
      );
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningOffline(false);
    }
  };

  const handleRunCompare = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrompt = prompt.trim();
    const valid = candidates.filter((c) => c.agentId && c.label.trim());
    if (!cleanPrompt || valid.length === 0) {
      onFlash(
        t(
          "Enter a prompt and select at least one candidate.",
          "Masukkan prompt dan pilih minimal satu kandidat.",
        ),
      );
      return;
    }
    setRunningCompare(true);
    try {
      const res = await window.sapbot.runPromptModelComparison({
        prompt: cleanPrompt,
        candidates: valid.map((c) => ({
          label: c.label.trim(),
          agentId: c.agentId,
          overrideModel: c.overrideModel.trim() || null,
        })),
      });
      setCompareResult(res);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningCompare(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Deterministic Offline Eval Suite */}
      <div className="k3-pane space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-[var(--k3-accent)]" />
              <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                {t(
                  "Deterministic Safety & Reliability Eval Suite",
                  "Suite Eval Keamanan & Keandalan Deterministik",
                )}
              </h3>
            </div>
            <p className="text-xs text-[var(--k3-text-muted)]">
              {t(
                "Zero-cost local benchmark verifying Prefix Cache Invariance, Compaction Retention, Skill Trigger Recall, and Shell AST Guardrails.",
                "Benchmark lokal tanpa biaya token untuk memverifikasi Cache Prefix, Retensi Kompaksi, Recall Skill, dan Guardrail Shell AST.",
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={runningOffline}
            onClick={() => void handleRunOffline()}
            className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
          >
            <Play className="h-3.5 w-3.5" />
            <span>
              {runningOffline ? t("Running...", "Menjalankan...") : t("Run Eval Suite", "Jalankan Eval")}
            </span>
          </button>
        </div>

        {offlineReport ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--k3-text-secondary)]">
              <span
                className={`font-semibold ${
                  offlineReport.passed ? "text-[var(--k3-status-success)]" : "text-[var(--k3-status-danger)]"
                }`}
              >
                {offlineReport.passed ? "PASS" : "FAIL"} ({offlineReport.summary.passedSuites}/
                {offlineReport.summary.totalSuites})
              </span>
              <span>{offlineReport.durationMs}ms</span>
              <span>{new Date(offlineReport.generatedAt).toLocaleTimeString()}</span>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {offlineReport.suites.map((suite) => (
                <div key={suite.id} className="k3-surface space-y-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {suite.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--k3-status-success)]" />
                      ) : (
                        <XCircle className="h-4 w-4 text-[var(--k3-status-danger)]" />
                      )}
                      <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                        {suite.name}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[var(--k3-text-muted)]">
                      {suite.durationMs}ms
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(suite.metrics).map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-secondary)]"
                      >
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] text-[var(--k3-text-muted)]">{suite.details.join(" · ")}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Live Side-by-Side Prompt / Model Comparison */}
      <form onSubmit={handleRunCompare} className="k3-pane space-y-4 p-4">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
            {t("Side-by-Side Prompt & Model Comparison", "Perbandingan Prompt & Model Berdampingan")}
          </h3>
          <p className="text-xs text-[var(--k3-text-muted)]">
            {t(
              "Send the same prompt to up to 4 agents or model overrides in parallel to compare latency, quality, and conciseness.",
              "Kirim prompt yang sama ke hingga 4 agen/model secara paralel untuk membandingkan kecepatan, kualitas, dan keringkasan.",
            )}
          </p>
        </div>

        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t(
            "Enter an evaluation prompt (e.g. Write a 3-bullet executive summary of our Q4 strategy)...",
            "Masukkan prompt uji (cth. Buat ringkasan eksekutif 3 poin untuk strategi peluncuran produk)...",
          )}
          className="k3-input w-full px-3 py-2 text-xs"
        />

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--k3-text-secondary)]">
              {t("Candidates", "Kandidat")} ({candidates.length}/4)
            </span>
            {candidates.length < 4 ? (
              <button
                type="button"
                onClick={() =>
                  setCandidates((prev) => [
                    ...prev,
                    {
                      id: `c-${Date.now()}`,
                      label: `Candidate ${String.fromCharCode(65 + prev.length)}`,
                      agentId: agents[0]?.id ?? "",
                      overrideModel: "",
                    },
                  ])
                }
                className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
              >
                <Plus className="h-3 w-3" />
                <span>{t("Add Candidate", "Tambah Kandidat")}</span>
              </button>
            ) : null}
          </div>

          <div className="space-y-2">
            {agents.length === 0 ? (
              <div className="k3-surface rounded-xl p-4 text-center text-xs text-[var(--k3-text-secondary)]">
                {t(
                  "Create at least one agent first to run side-by-side model comparisons.",
                  "Buat minimal satu agen terlebih dahulu untuk menjalankan perbandingan model berdampingan.",
                )}
              </div>
            ) : (
              candidates.map((cand) => (
                <div key={cand.id} className="k3-surface grid gap-2 p-2.5 md:grid-cols-[140px_1fr_1fr_auto]">
                  <input
                    type="text"
                    value={cand.label}
                    onChange={(e) =>
                      setCandidates((prev) =>
                        prev.map((x) => (x.id === cand.id ? { ...x, label: e.target.value } : x)),
                      )
                    }
                    className="k3-input px-2 py-1 text-xs"
                    placeholder="Label"
                  />
                  <select
                    value={cand.agentId}
                    onChange={(e) =>
                      setCandidates((prev) =>
                        prev.map((x) => (x.id === cand.id ? { ...x, agentId: e.target.value } : x)),
                      )
                    }
                    className="k3-input px-2 py-1 text-xs"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.model || a.providerId})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={cand.overrideModel}
                    onChange={(e) =>
                      setCandidates((prev) =>
                        prev.map((x) => (x.id === cand.id ? { ...x, overrideModel: e.target.value } : x)),
                      )
                    }
                    placeholder={t("Optional model override (e.g. gpt-4.1)", "Override model opsional")}
                    className="k3-input px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={candidates.length <= 1}
                    onClick={() => setCandidates((prev) => prev.filter((x) => x.id !== cand.id))}
                    className="rounded p-1.5 text-[var(--k3-text-muted)] hover:text-[var(--k3-status-danger)] disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={runningCompare || !prompt.trim() || agents.length === 0}
            className="k3-cta-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5" />
            <span>
              {runningCompare
                ? t("Comparing...", "Membandingkan...")
                : t("Run Side-by-Side Comparison", "Jalankan Perbandingan")}
            </span>
          </button>
        </div>

        {compareResult ? (
          <div className="grid gap-3 pt-2 md:grid-cols-2">
            {compareResult.results.map((r) => (
              <div key={`${r.label}-${r.agentId}`} className="k3-surface space-y-2 p-3">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border)] pb-1.5">
                  <div>
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">{r.label}</div>
                    <div className="font-mono text-[10px] text-[var(--k3-text-muted)]">
                      {r.agentName} · {r.providerId}/{r.model}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[10px] text-[var(--k3-text-muted)]">
                    <div>{r.durationMs}ms</div>
                    <div>{r.charCount} chars</div>
                  </div>
                </div>
                {r.ok ? (
                  <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--k3-text-primary)]">
                    {r.output}
                  </pre>
                ) : (
                  <p className="text-xs text-[var(--k3-status-danger)]">{r.error}</p>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </form>
    </div>
  );
}
