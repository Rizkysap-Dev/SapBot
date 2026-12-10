# SapBot Eval Suite (Wave 5C)

Deterministic and optional live regression benchmarks for SapBot core intelligence, prompt caching, memory compaction, skill auto-activation, and shell security guardrails.

## Commands

- **Offline deterministic suite (default, CI-safe, `< 2s`, zero API cost):**
  ```bash
  bun run eval
  ```
- **JSON output (for automation or tracking):**
  ```bash
  bun run eval -- --json
  ```
- **Live provider probe (optional, requires `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`):**
  ```bash
  bun run eval -- --live
  ```

## Benchmark Suites
1. `prefix_cache_invariance` — verifies byte-for-byte SHA-256 stability of `system[0]` (`systemPrompt`) across turns with varying prompts, memories, shared KV, and compacted summaries.
2. `compaction_retention` — verifies key decisions, file paths, symbols, and constraints survive deterministic thread compaction.
3. `skill_trigger_recall` — checks skill auto-activation accuracy and negative control specificity.
4. `shell_ast_guard_precision` — measures TP/TN/FP/FN and F1 on labeled destructive vs. benign developer shell commands.
