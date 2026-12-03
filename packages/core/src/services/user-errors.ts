import { redactSecretsFromText } from "../tools/secret-redaction.js";

export type UserErrorCategory =
  | "rate_limit"
  | "auth"
  | "network"
  | "estop"
  | "storage"
  | "permission"
  | "context_limit"
  | "timeout"
  | "validation"
  | "provider"
  | "unknown";

export interface ClassifiedUserError {
  category: UserErrorCategory;
  errorReference: string;
  title: string;
  message: string;
  actionHint: string;
  retryable: boolean;
  sanitizedDetail: string;
}

/**
 * Strips stack frames, raw bearer/API tokens, and user home-directory paths
 * from raw error text before showing anything to end users or logs.
 */
export function sanitizeErrorDetail(raw: string): string {
  const withoutStacks = raw
    .split(/\r?\n/u)
    .filter((line) => !/^\s+at\s+(?:async\s+)?[^\s]+/u.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const redactedSecrets = redactSecretsFromText(withoutStacks);
  const redactedPaths = redactedSecrets
    .replace(/\/Users\/[^/\s"':;)]+/g, "~")
    .replace(/\/home\/[^/\s"':;)]+/g, "~")
    .replace(/[A-Za-z]:\\Users\\[^\\\s"':;)]+/g, "~");

  if (redactedPaths.length <= 240) {
    return redactedPaths;
  }
  return `${redactedPaths.slice(0, 237)}...`;
}

function extractRawErrorText(err: unknown): string {
  if (err instanceof Error) {
    const errWithCode = err as Error & { code?: unknown; status?: unknown; cause?: unknown };
    const codePrefix =
      typeof errWithCode.code === "string" && errWithCode.code.trim() ? `[${errWithCode.code.trim()}] ` : "";
    const statusPrefix = typeof errWithCode.status === "number" ? `HTTP ${errWithCode.status} ` : "";
    return `${statusPrefix}${codePrefix}${err.message}`.trim();
  }
  if (typeof err === "string") return err.trim();
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/**
 * Maps raw runtime, HTTP, SQLite, auth, and security errors into structured
 * user-safe descriptors with stable `errorReference` codes.
 */
export function classifyUserError(err: unknown): ClassifiedUserError {
  const raw = extractRawErrorText(err);
  const sanitizedDetail = sanitizeErrorDetail(raw) || "Unexpected error";
  const lower = sanitizedDetail.toLowerCase();

  // 1. Global Emergency Stop
  if (lower.includes("emergency stop") || lower.includes("estop")) {
    return {
      category: "estop",
      errorReference: "security/estop_active",
      title: "Emergency Stop Active",
      message: "Emergency Stop (ESTOP) is active and paused agent execution.",
      actionHint:
        "Release ESTOP from the tray menu, Security panel, or `sapbot estop reset` before resuming.",
      retryable: true,
      sanitizedDetail,
    };
  }

  // 2. Rate limits / HTTP 429 / Quota exhaustion
  if (
    /\b429\b/u.test(lower) ||
    /rate[_ -]?limit|too many requests|quota exceeded|resource_exhausted|near quota limit|cooldown/u.test(
      lower,
    )
  ) {
    return {
      category: "rate_limit",
      errorReference: "http/429/rate_limit",
      title: "Provider Rate Limit / Quota Reached",
      message: "The upstream model provider temporarily rate-limited or exhausted the active account quota.",
      actionHint: "Wait for cooldown recovery or switch to another configured provider account.",
      retryable: true,
      sanitizedDetail,
    };
  }

  // 3. Authentication / session expiration
  if (
    /\b(?:401|403)\b/u.test(lower) ||
    /unauthorized|auth_required|authentication|invalid[_ ]api[_ ]key|token expired|session expired|not authenticated|not logged into|not logged in|reauthenticate|login required/u.test(
      lower,
    )
  ) {
    const isOAuthOrSessionLogin =
      /auth_required|not logged into|not logged in|login required|reauthenticate|oauth/u.test(lower) &&
      !/invalid[_ ]api[_ ]key|\bapi[_ ]key\b/u.test(lower);
    return {
      category: "auth",
      errorReference:
        /\b401\b|auth_required|token expired|session expired|login required|reauthenticate|not logged into|not logged in/u.test(
          lower,
        )
          ? "auth/session_expired"
          : "auth/unauthorized",
      title: "Authentication Required",
      message: "Provider or integration credentials are missing, expired, or rejected.",
      actionHint: isOAuthOrSessionLogin
        ? "Sign in again (or configure a supported API key) in Provider Settings."
        : "Reconnect your account or update the API key in Provider Settings.",
      retryable: false,
      sanitizedDetail,
    };
  }

  // 4. Context window / token limit exceeded
  if (
    /context[_ ]length|context window|maximum context|too many tokens|prompt is too long|token limit/u.test(
      lower,
    )
  ) {
    return {
      category: "context_limit",
      errorReference: "provider/context_overflow",
      title: "Context Window Limit Exceeded",
      message: "The conversation exceeded the model's maximum context window.",
      actionHint: "Compact the thread or start a fresh thread for this task.",
      retryable: true,
      sanitizedDetail,
    };
  }

  // 5. Network / DNS / Socket errors
  const errnoMatch = sanitizedDetail.match(
    /\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE)\b/,
  );
  if (errnoMatch?.[1]) {
    const code = errnoMatch[1];
    return {
      category: "network",
      errorReference: `errno/${code}`,
      title: "Network Connection Failed",
      message: `Unable to reach the target endpoint (${code}).`,
      actionHint: "Verify internet connectivity, proxy/VPN configuration, and endpoint URL.",
      retryable: true,
      sanitizedDetail,
    };
  }

  // 6. Timeout
  if (
    /\bETIMEDOUT\b|timed out|timeout exceeded|request timeout|aborted due to timeout/iu.test(sanitizedDetail)
  ) {
    return {
      category: "timeout",
      errorReference: "net/timeout",
      title: "Operation Timed Out",
      message: "The operation took too long and timed out before completing.",
      actionHint: "Retry the request or increase the tool/provider timeout budget.",
      retryable: true,
      sanitizedDetail,
    };
  }

  // 7. SQLite / storage lock errors
  if (/sqlite_busy|database is locked|sqlite_readonly|disk i\/o error|enospc/iu.test(lower)) {
    return {
      category: "storage",
      errorReference: lower.includes("enospc") ? "fs/no_space" : "sqlite/busy",
      title: "Local Storage Error",
      message: lower.includes("enospc")
        ? "Insufficient disk space to persist state."
        : "The local database is temporarily busy or locked by another process.",
      actionHint: lower.includes("enospc")
        ? "Free up local disk space and retry."
        : "Wait briefly and retry once background writes settle.",
      retryable: !lower.includes("enospc"),
      sanitizedDetail,
    };
  }

  // 8. Permission / guardrail / path block
  if (
    /permission denied|blocked by safety|blocked by runtime policy|blocked unsafe|eacces|eperm|escapes workspace/iu.test(
      lower,
    )
  ) {
    return {
      category: "permission",
      errorReference: "security/permission_denied",
      title: "Permission or Safety Guardrail",
      message: "The requested action was blocked by workspace permissions or security guardrails.",
      actionHint: "Review the agent's permission mode or grant approval for the requested path/tool.",
      retryable: false,
      sanitizedDetail,
    };
  }

  // 9. Validation errors
  if (/invalid|required|malformed|cannot parse|unknown tool/iu.test(lower)) {
    return {
      category: "validation",
      errorReference: "validation/invalid_input",
      title: "Invalid Request or Arguments",
      message: "The operation could not run because one or more inputs were invalid.",
      actionHint: "Check the input format or parameters and try again.",
      retryable: false,
      sanitizedDetail,
    };
  }

  // 10. Upstream HTTP 5xx
  const http5xxMatch = sanitizedDetail.match(/\b(50[0-9])\b/);
  if (http5xxMatch?.[1] || /upstream provider|service unavailable|bad gateway|overloaded/iu.test(lower)) {
    const code = http5xxMatch?.[1] ?? "5xx";
    return {
      category: "provider",
      errorReference: `http/${code}/upstream_error`,
      title: "Upstream Provider Error",
      message: "The upstream service returned a temporary server error.",
      actionHint: "Retry in a few moments or switch to a fallback model.",
      retryable: true,
      sanitizedDetail,
    };
  }

  return {
    category: "unknown",
    errorReference: "runtime/unexpected",
    title: "Execution Error",
    message: sanitizedDetail,
    actionHint: "Check the detailed diagnostic log if the problem persists.",
    retryable: false,
    sanitizedDetail,
  };
}

/**
 * Formats an error into a concise, redacted message containing a stable
 * `[errorReference]` tag and actionable recovery hint.
 */
export function formatUserErrorWithReference(err: unknown): string {
  const classified = classifyUserError(err);
  const baseMessage =
    classified.category === "unknown"
      ? classified.message
      : classified.sanitizedDetail && classified.sanitizedDetail.length <= 160
        ? classified.sanitizedDetail
        : classified.message;
  return `${baseMessage} [${classified.errorReference}] (${classified.actionHint})`;
}
