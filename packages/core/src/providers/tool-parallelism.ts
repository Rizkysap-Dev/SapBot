import { isReadOnlyMcpToolName } from "../tools/mcp-permission-helpers.js";

/**
 * Builtin tools that are strictly read-only and stateless, making it safe to
 * execute consecutive calls concurrently in a single provider tool-call wave.
 */
export const PARALLEL_SAFE_READ_ONLY_TOOLS = new Set<string>([
  "read_file",
  "list_files",
  "grep_search",
  "memory_search",
  "knowledge_search",
  "history_search",
  "history_read",
  "read_local_skill",
  "list_tables",
  "query_data",
  "web_search",
  "fetch_url",
  "deep_research",
  "read_agent_recent_activity",
  "list_task_leases",
  "list_issues",
  "list_artifacts",
  "read_artifact_comments",
  "get_pipeline_checkpoint",
  "routine_notepad_get",
  "list_sites",
  "gmail_search",
  "gmail_read",
  "gcal_list_events",
  "gdrive_search",
  "gdrive_read",
  "linkedin_get_profile",
  "github_list_repos",
  "github_list_issues",
  "github_get_issue",
  "composio_list_actions",
  "external_vault_list",
  "mac_node_status",
  "tool_search",
  "list_agents",
  "list_channels",
  "read_channel_history",
  "shared_kv_get",
  "shared_kv_list",
]);

export const MAX_PARALLEL_TOOL_WAVE = 8;

export function isParallelSafeToolCall(toolName: string): boolean {
  const normalized = toolName.trim();
  if (!normalized) return false;
  if (PARALLEL_SAFE_READ_ONLY_TOOLS.has(normalized)) {
    return true;
  }
  if (normalized.startsWith("mcp__") && isReadOnlyMcpToolName(normalized)) {
    return true;
  }
  return false;
}

export interface ToolCallWave<T> {
  parallel: boolean;
  calls: T[];
}

/**
 * Groups consecutive parallel-safe read-only tool calls into bounded concurrent
 * waves while keeping mutating, interactive, or stateful tools strictly sequential
 * in their original emission order.
 */
export function partitionToolCallWaves<T extends { name: string }>(
  calls: readonly T[],
  maxWaveSize = MAX_PARALLEL_TOOL_WAVE,
): ToolCallWave<T>[] {
  const limit = Math.max(1, Math.floor(maxWaveSize));
  const waves: ToolCallWave<T>[] = [];
  let currentReadBatch: T[] = [];

  const flushReadBatch = (): void => {
    if (currentReadBatch.length === 0) return;
    waves.push({
      parallel: currentReadBatch.length > 1,
      calls: currentReadBatch,
    });
    currentReadBatch = [];
  };

  for (const call of calls) {
    if (isParallelSafeToolCall(call.name)) {
      currentReadBatch.push(call);
      if (currentReadBatch.length >= limit) {
        flushReadBatch();
      }
    } else {
      flushReadBatch();
      waves.push({ parallel: false, calls: [call] });
    }
  }
  flushReadBatch();
  return waves;
}
