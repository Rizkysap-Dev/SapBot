import variant from "@jitl/quickjs-singlefile-cjs-release-sync";
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from "quickjs-emscripten-core";
import { redactSecretsFromText } from "./secret-redaction.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
const DEFAULT_STACK_SIZE_BYTES = 1024 * 1024;
const MAX_TOOL_CALLS_PER_SCRIPT = 50;
const MAX_OUTPUT_CHARS = 50 * 1024;
const MAX_LOG_ENTRIES = 120;

export const EXECUTE_CODE_ALLOWED_TOOLS = new Set([
  "read_file",
  "list_files",
  "grep_search",
  "memory_search",
  "history_search",
  "read_local_skill",
  "routine_notepad_get",
  "routine_notepad_set",
]);

export interface CodeExecutionResult {
  ok: boolean;
  result?: unknown;
  logs: string[];
  toolCallCount: number;
  error?: string;
}

export type CodeExecutionToolInvoker = (
  toolName: string,
  args: Record<string, unknown>,
) => Promise<{ content: string; isError: boolean }>;

let cachedModulePromise: Promise<QuickJSWASMModule> | null = null;

async function getQuickJsModule(): Promise<QuickJSWASMModule> {
  if (!cachedModulePromise) {
    cachedModulePromise = newQuickJSWASMModuleFromVariant(variant);
  }
  return cachedModulePromise;
}

const CODE_EXEC_PRELUDE = `
const log = (...args) => {
  __sapbot_code_log(args.map((a) => {
    if (typeof a === "string") return a;
    try { return JSON.stringify(a); } catch { return String(a); }
  }).join(" "));
};
const callTool = (name, args = {}) => __sapbot_invoke_tool(String(name || ""), args && typeof args === "object" ? args : {});
const readFile = (filePath, offset, limit) => callTool("read_file", {
  path: String(filePath || ""),
  ...(offset !== undefined ? { offset } : {}),
  ...(limit !== undefined ? { limit } : {}),
});
const listFiles = (dirPath = ".") => callTool("list_files", { path: String(dirPath || ".") });
const grepSearch = (pattern, targetPath) => callTool("grep_search", {
  pattern: String(pattern || ""),
  ...(targetPath ? { path: String(targetPath) } : {}),
});
const memorySearch = (query, limit) => callTool("memory_search", {
  query: String(query || ""),
  ...(limit !== undefined ? { limit } : {}),
});
const historySearch = (query, limit) => callTool("history_search", {
  query: String(query || ""),
  ...(limit !== undefined ? { limit } : {}),
});
const jsonParse = (raw, fallback = null) => {
  try { return JSON.parse(String(raw)); } catch { return fallback; }
};
`;

function truncateHeadTailText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const half = Math.floor((maxChars - 80) / 2);
  return `${text.slice(0, half)}\n... [${text.length - maxChars} chars truncated] ...\n${text.slice(-half)}`;
}

/**
 * Executes a single-turn JS batch script inside an isolated QuickJS WASM sandbox,
 * allowing an LLM to chain up to 50 read/search/notepad tool calls in one round-trip.
 */
export async function runSandboxedCodeExecution(
  rawCode: string,
  invokeTool: CodeExecutionToolInvoker,
  options?: {
    timeoutMs?: number;
    maxToolCalls?: number;
  },
): Promise<CodeExecutionResult> {
  const code = rawCode.trim();
  if (!code) {
    return { ok: false, logs: [], toolCallCount: 0, error: "code is required for execute_code." };
  }
  if (code.length > 64 * 1024) {
    return { ok: false, logs: [], toolCallCount: 0, error: "code exceeds 64 KB size limit." };
  }

  const timeoutMs = Math.min(30_000, Math.max(1_000, Math.round(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)));
  const maxToolCalls = Math.min(MAX_TOOL_CALLS_PER_SCRIPT, Math.max(1, options?.maxToolCalls ?? 50));
  const deadline = Date.now() + timeoutMs;

  const logs: string[] = [];
  let totalLogChars = 0;
  let toolCallCount = 0;

  const QuickJS = await getQuickJsModule();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(DEFAULT_MEMORY_LIMIT_BYTES);
  runtime.setMaxStackSize(DEFAULT_STACK_SIZE_BYTES);
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();

  try {
    const logFn = vm.newFunction("__sapbot_code_log", (msgHandle) => {
      if (logs.length >= MAX_LOG_ENTRIES || totalLogChars >= MAX_OUTPUT_CHARS) return;
      const safe = redactSecretsFromText(vm.getString(msgHandle)).slice(0, 2000);
      logs.push(safe);
      totalLogChars += safe.length;
    });
    vm.setProp(vm.global, "__sapbot_code_log", logFn);
    logFn.dispose();

    const invokeFn = vm.newFunction("__sapbot_invoke_tool", (nameHandle, argsHandle) => {
      const deferred = vm.newPromise();
      const toolName = vm.getString(nameHandle).trim();
      const toolArgsRaw = vm.dump(argsHandle);
      const toolArgs =
        toolArgsRaw && typeof toolArgsRaw === "object" && !Array.isArray(toolArgsRaw)
          ? (toolArgsRaw as Record<string, unknown>)
          : {};

      toolCallCount += 1;
      if (toolCallCount > maxToolCalls) {
        const err = vm.newError(`Exceeded max ${maxToolCalls} tool calls per execute_code turn.`);
        deferred.reject(err);
        err.dispose();
        return deferred.handle;
      }
      if (!EXECUTE_CODE_ALLOWED_TOOLS.has(toolName)) {
        const err = vm.newError(
          `Tool "${toolName}" is not permitted inside execute_code (allowed: ${Array.from(EXECUTE_CODE_ALLOWED_TOOLS).join(", ")}).`,
        );
        deferred.reject(err);
        err.dispose();
        return deferred.handle;
      }

      void invokeTool(toolName, toolArgs)
        .then((res) => {
          const payloadJson = JSON.stringify({
            ok: !res.isError,
            content: redactSecretsFromText(res.content),
          });
          const evalHandle = vm.evalCode(`(${payloadJson})`);
          if (evalHandle.error) {
            deferred.reject(evalHandle.error);
            evalHandle.error.dispose();
          } else {
            deferred.resolve(evalHandle.value);
            evalHandle.value.dispose();
          }
          runtime.executePendingJobs();
        })
        .catch((err) => {
          const errHandle = vm.newError(
            redactSecretsFromText(err instanceof Error ? err.message : String(err)),
          );
          deferred.reject(errHandle);
          errHandle.dispose();
          runtime.executePendingJobs();
        });

      return deferred.handle;
    });
    vm.setProp(vm.global, "__sapbot_invoke_tool", invokeFn);
    invokeFn.dispose();

    const wrappedSource = `
      (async () => {
        ${CODE_EXEC_PRELUDE}
        return await (async () => {
          ${code}
        })();
      })()
    `;
    const evalRes = vm.evalCode(wrappedSource, "sapbot-execute-code.js");
    if (evalRes.error) {
      const dumped = vm.dump(evalRes.error);
      evalRes.error.dispose();
      const msg =
        typeof dumped === "object" && dumped && "message" in dumped
          ? String((dumped as { message: unknown }).message)
          : String(dumped);
      return { ok: false, logs, toolCallCount, error: redactSecretsFromText(msg) };
    }

    const promiseHandle = evalRes.value;
    const pumpInterval = setInterval(() => {
      try {
        runtime.executePendingJobs();
      } catch {
        // Ignore shutdown races
      }
    }, 5);
    pumpInterval.unref();

    let settled: Awaited<ReturnType<typeof vm.resolvePromise>>;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        const t = setTimeout(() => {
          reject(new Error(`execute_code timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        t.unref();
      });
      const resolution = vm.resolvePromise(promiseHandle);
      promiseHandle.dispose();
      runtime.executePendingJobs();
      settled = await Promise.race([resolution, timeoutPromise]);
    } catch (err) {
      return {
        ok: false,
        logs,
        toolCallCount,
        error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
      };
    } finally {
      clearInterval(pumpInterval);
    }

    if (settled.error) {
      const dumped = vm.dump(settled.error);
      settled.error.dispose();
      const msg =
        typeof dumped === "object" && dumped && "message" in dumped
          ? String((dumped as { message: unknown }).message)
          : String(dumped);
      return { ok: false, logs, toolCallCount, error: redactSecretsFromText(msg) };
    }

    const rawResult = vm.dump(settled.value);
    settled.value.dispose();
    const resultStr =
      typeof rawResult === "string"
        ? redactSecretsFromText(rawResult)
        : redactSecretsFromText(JSON.stringify(rawResult ?? null, null, 2));
    const boundedResultStr = truncateHeadTailText(resultStr, MAX_OUTPUT_CHARS);
    let finalResult: unknown = boundedResultStr;
    if (boundedResultStr === resultStr && typeof rawResult !== "string") {
      try {
        finalResult = JSON.parse(resultStr);
      } catch {
        finalResult = boundedResultStr;
      }
    }

    return {
      ok: true,
      result: finalResult,
      logs,
      toolCallCount,
    };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
