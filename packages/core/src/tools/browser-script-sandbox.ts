import variant from "@jitl/quickjs-singlefile-cjs-release-sync";
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from "quickjs-emscripten-core";
import { QuickJsAsyncLifetime } from "./quickjs-async-lifetime.js";
import { browserSensitiveValueScrubber, redactSecretsFromText } from "./secret-redaction.js";

const DEFAULT_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
const DEFAULT_STACK_SIZE_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESULT_JSON_BYTES = 64 * 1024;
const MAX_LOG_ENTRIES = 100;
const MAX_LOG_TOTAL_CHARS = 8 * 1024;
const MAX_STEPS_PER_SCRIPT = 80;

export interface BrowserScriptStepRequest {
  action: "click" | "type" | "snapshot" | "extract_text" | "wait";
  selector?: string;
  text?: string;
  clearFirst?: boolean;
  submit?: boolean;
  waitMs?: number;
}

export interface BrowserScriptRunResult {
  ok: boolean;
  result?: unknown;
  logs: string[];
  stepCount: number;
  error?: string;
}

export type BrowserScriptStepExecutor = (step: BrowserScriptStepRequest) => Promise<Record<string, unknown>>;

let cachedQuickJsModulePromise: Promise<QuickJSWASMModule> | null = null;

async function getQuickJsWasmModule(): Promise<QuickJSWASMModule> {
  if (!cachedQuickJsModulePromise) {
    cachedQuickJsModulePromise = newQuickJSWASMModuleFromVariant(variant);
  }
  return cachedQuickJsModulePromise;
}

const SANDBOX_PRELUDE = `
const log = (...args) => {
  __sapbot_log(args.map((a) => {
    if (typeof a === "string") return a;
    try { return JSON.stringify(a); } catch { return String(a); }
  }).join(" "));
};
const click = (selector) => __sapbot_step({ action: "click", selector: String(selector || "") });
const type = (selector, text, opts = {}) => __sapbot_step({
  action: "type",
  selector: String(selector || ""),
  text: String(text ?? ""),
  clearFirst: Boolean(opts && opts.clearFirst),
  submit: Boolean(opts && opts.submit),
});
const snapshot = () => __sapbot_step({ action: "snapshot" });
const extractText = (selector) => __sapbot_step({
  action: "extract_text",
  ...(selector ? { selector: String(selector) } : {}),
});
const waitFor = (ms) => __sapbot_step({ action: "wait", waitMs: Number(ms) || 500 });
const sleep = waitFor;
`;

/**
 * Executes an untrusted multi-step browser script inside an isolated QuickJS WASM VM
 * with strict heap/stack/CPU/output bounds and automatic secret/card scrubbing.
 */
export async function runSandboxedBrowserScript(
  rawScript: string,
  stepExecutor: BrowserScriptStepExecutor,
  tabKey = "default",
  options?: {
    timeoutMs?: number;
    memoryLimitBytes?: number;
    signal?: AbortSignal;
  },
): Promise<BrowserScriptRunResult> {
  if (options?.signal?.aborted) {
    return { ok: false, logs: [], stepCount: 0, error: "Browser run_script aborted." };
  }
  const script = rawScript.trim();
  if (!script) {
    return { ok: false, logs: [], stepCount: 0, error: "script is required for run_script." };
  }
  if (script.length > 64 * 1024) {
    return { ok: false, logs: [], stepCount: 0, error: "run_script payload exceeds 64 KB limit." };
  }

  const timeoutMs = Math.min(30_000, Math.max(500, Math.round(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)));
  const memoryLimitBytes = options?.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES;
  const deadline = Date.now() + timeoutMs;

  const logs: string[] = [];
  let logTotalChars = 0;
  let stepCount = 0;

  const signal = options?.signal;
  const QuickJS = await getQuickJsWasmModule();
  if (signal?.aborted) {
    return { ok: false, logs: [], stepCount: 0, error: "Browser run_script aborted." };
  }
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(memoryLimitBytes);
  runtime.setMaxStackSize(DEFAULT_STACK_SIZE_BYTES);
  runtime.setInterruptHandler(() => Date.now() > deadline || Boolean(signal?.aborted));

  const vm = runtime.newContext();
  const asyncLifetime = new QuickJsAsyncLifetime(vm);

  try {
    const logFn = vm.newFunction("__sapbot_log", (msgHandle) => {
      if (logs.length >= MAX_LOG_ENTRIES || logTotalChars >= MAX_LOG_TOTAL_CHARS) return;
      const rawLine = vm.getString(msgHandle);
      const safeLine = browserSensitiveValueScrubber.scrubText(tabKey, rawLine).slice(0, 1024);
      logs.push(safeLine);
      logTotalChars += safeLine.length;
    });
    vm.setProp(vm.global, "__sapbot_log", logFn);
    logFn.dispose();

    const stepFn = vm.newFunction("__sapbot_step", (stepHandle) => {
      const deferred = asyncLifetime.newPromise();
      const rawPayload = vm.dump(stepHandle) as Record<string, unknown> | null;
      stepCount += 1;

      if (stepCount > MAX_STEPS_PER_SCRIPT) {
        const errHandle = vm.newError(`Exceeded maximum ${MAX_STEPS_PER_SCRIPT} browser script steps.`);
        deferred.reject(errHandle);
        errHandle.dispose();
        return deferred.handle;
      }

      if (signal?.aborted) {
        const errHandle = vm.newError("Browser run_script aborted.");
        deferred.reject(errHandle);
        errHandle.dispose();
        return deferred.handle;
      }

      if (Date.now() > deadline) {
        const errHandle = vm.newError("Browser script timed out.");
        deferred.reject(errHandle);
        errHandle.dispose();
        return deferred.handle;
      }

      const action = String(rawPayload?.action ?? "");
      if (
        action !== "click" &&
        action !== "type" &&
        action !== "snapshot" &&
        action !== "extract_text" &&
        action !== "wait"
      ) {
        const errHandle = vm.newError(`Unsupported sandbox browser step action "${action}".`);
        deferred.reject(errHandle);
        errHandle.dispose();
        return deferred.handle;
      }

      const stepReq: BrowserScriptStepRequest = {
        action,
        ...(typeof rawPayload?.selector === "string" ? { selector: rawPayload.selector } : {}),
        ...(typeof rawPayload?.text === "string" ? { text: rawPayload.text } : {}),
        ...(typeof rawPayload?.clearFirst === "boolean" ? { clearFirst: rawPayload.clearFirst } : {}),
        ...(typeof rawPayload?.submit === "boolean" ? { submit: rawPayload.submit } : {}),
        ...(typeof rawPayload?.waitMs === "number" ? { waitMs: rawPayload.waitMs } : {}),
      };

      void asyncLifetime.run(
        deferred,
        async () => {
          const res = await stepExecutor(stepReq);
          return JSON.stringify(browserSensitiveValueScrubber.scrubPayload(tabKey, res));
        },
        redactSecretsFromText,
      );

      return deferred.handle;
    });
    vm.setProp(vm.global, "__sapbot_step", stepFn);
    stepFn.dispose();

    const wrappedSource = `
      (async () => {
        ${SANDBOX_PRELUDE}
        return await (async () => {
          ${script}
        })();
      })()
    `;

    const evalRes = vm.evalCode(wrappedSource, "sapbot-browser-script.js");
    if (evalRes.error) {
      const dumped = vm.dump(evalRes.error);
      evalRes.error.dispose();
      const message =
        typeof dumped === "object" && dumped && "message" in dumped
          ? String((dumped as { message: unknown }).message)
          : String(dumped);
      return {
        ok: false,
        logs,
        stepCount,
        error: browserSensitiveValueScrubber.scrubText(tabKey, message),
      };
    }

    const promiseHandle = evalRes.value;
    const pumpInterval = setInterval(() => {
      try {
        runtime.executePendingJobs().dispose();
      } catch {
        // Ignore VM error if already shutting down
      }
    }, 5);
    pumpInterval.unref();

    let settled: Awaited<ReturnType<typeof vm.resolvePromise>>;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(new Error(`Browser run_script timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        timeoutTimer.unref();
      });
      const racers: Array<Promise<Awaited<ReturnType<typeof vm.resolvePromise>>>> = [
        vm.resolvePromise(promiseHandle),
        timeoutPromise,
      ];
      if (signal) {
        racers.push(
          new Promise<never>((_resolve, reject) => {
            const abortErr = () =>
              reject(
                signal.reason instanceof Error ? signal.reason : new Error("Browser run_script aborted."),
              );
            if (signal.aborted) {
              abortErr();
              return;
            }
            onAbort = abortErr;
            signal.addEventListener("abort", abortErr, { once: true });
          }),
        );
      }
      promiseHandle.dispose();
      runtime.executePendingJobs().dispose();
      settled = await Promise.race(racers);
    } catch (err) {
      return {
        ok: false,
        logs,
        stepCount,
        error: browserSensitiveValueScrubber.scrubText(
          tabKey,
          err instanceof Error ? err.message : String(err),
        ),
      };
    } finally {
      clearInterval(pumpInterval);
      clearTimeout(timeoutTimer);
      if (onAbort) {
        signal?.removeEventListener("abort", onAbort);
      }
    }

    if (settled.error) {
      const dumpedErr = vm.dump(settled.error);
      settled.error.dispose();
      const errMsg =
        typeof dumpedErr === "object" && dumpedErr && "message" in dumpedErr
          ? String((dumpedErr as { message: unknown }).message)
          : String(dumpedErr);
      return {
        ok: false,
        logs,
        stepCount,
        error: browserSensitiveValueScrubber.scrubText(tabKey, errMsg),
      };
    }

    const rawResult = vm.dump(settled.value);
    settled.value.dispose();

    const scrubbedResult = browserSensitiveValueScrubber.scrubPayload(tabKey, rawResult);
    let serializedLen = 0;
    try {
      serializedLen = JSON.stringify(scrubbedResult)?.length ?? 0;
    } catch {
      return {
        ok: false,
        logs,
        stepCount,
        error: "Browser run_script result could not be serialized to JSON.",
      };
    }
    if (serializedLen > MAX_RESULT_JSON_BYTES) {
      return {
        ok: false,
        logs,
        stepCount,
        error: `Browser run_script output exceeds ${MAX_RESULT_JSON_BYTES} bytes limit.`,
      };
    }

    return {
      ok: true,
      result: scrubbedResult,
      logs,
      stepCount,
    };
  } finally {
    asyncLifetime.dispose();
    vm.dispose();
    runtime.dispose();
  }
}
