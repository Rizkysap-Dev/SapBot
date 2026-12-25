# SapBot Eval Suite

Deterministic safety/reliability benchmarks and live side-by-side prompt/model comparisons for SapBot core intelligence, prompt caching, memory compaction, skill auto-activation, and shell security guardrails.

## Ways to Run

### 1. Local Script (CI & Development)
- **Offline deterministic suite (default, CI-safe, `< 2s`, zero API cost):**
  ```bash
  bun run eval
  ```
- **JSON output (for automation or tracking):**
  ```bash
  bun run eval -- --json
  ```
- **CI-Gated Eval Datasets (`evals/datasets/*.jsonl`, runs in CI & release verification):**
  ```bash
  bun run evals:datasets
  ```
- **Live provider probe (optional, requires `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`):**
  ```bash
  bun run eval -- --live
  ```

### 2. Desktop UI (`Command Center → Eval Suite`)
- Run the 4 deterministic offline suites directly from **Command Center → Eval Suite** (`EvalSuitePanel.tsx`).
- Run **Side-by-Side Prompt & Model Comparisons** concurrently across up to 4 agents or model overrides to compare latency, conciseness, and output quality.

### 3. CLI & HTTP Bridge API
- **CLI:**
  ```bash
  node bin/sapbot-cli.mjs evals run
  ```
- **HTTP Bridge:**
  - `POST /api/evals/offline` — runs the 4 deterministic offline suites.
  - `POST /api/evals/compare` — runs parallel side-by-side prompt/model comparisons.

## Deterministic Benchmark Suites
1. `prefix_cache_invariance` — verifies byte-for-byte SHA-256 stability of `system[0]` (`systemPrompt`) across turns with varying prompts, memories, shared KV, and compacted summaries.
2. `compaction_retention` — verifies key decisions, file paths, symbols, and constraints survive deterministic thread compaction.
3. `skill_trigger_recall` — checks skill auto-activation accuracy and negative control specificity.
4. `shell_ast_guard_precision` — measures TP/TN/FP/FN and F1 on labeled destructive vs. benign developer shell commands.
