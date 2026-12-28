// Isolate React Native and Host mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { InteractionRequest, ResolveInteractionInput } from "@sapbot/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = process.argv[2] ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  __DEV__: false,
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

const container = (() => {
  const makeEl = (tagName: string) => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      ownerDocument,
      style: {},
      children: [] as unknown[],
      childNodes: [] as unknown[],
      attributes: {} as Record<string, string>,
      parentNode: null as unknown,
      addEventListener: noop,
      removeEventListener: noop,
      setAttribute(k: string, v: string) {
        (this.attributes as Record<string, string>)[k] = String(v);
      },
      removeAttribute(k: string) {
        delete (this.attributes as Record<string, string>)[k];
      },
      appendChild(child: Record<string, unknown>) {
        child.parentNode = this;
        (this.childNodes as unknown[]).push(child);
        if (child.nodeType === 1) (this.children as unknown[]).push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        const idx = (this.childNodes as unknown[]).indexOf(child);
        if (idx >= 0) (this.childNodes as unknown[]).splice(idx, 1);
        const cidx = (this.children as unknown[]).indexOf(child);
        if (cidx >= 0) (this.children as unknown[]).splice(cidx, 1);
        child.parentNode = null;
        return child;
      },
      insertBefore(child: Record<string, unknown>, ref: Record<string, unknown> | null) {
        child.parentNode = this;
        const nodes = this.childNodes as unknown[];
        const idx = ref ? nodes.indexOf(ref) : -1;
        if (idx >= 0) nodes.splice(idx, 0, child);
        else nodes.push(child);
        if (child.nodeType === 1) (this.children as unknown[]).push(child);
        return child;
      },
    };
    return el;
  };
  Object.assign(ownerDocument, {
    createElement: (tag: string) => makeEl(tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, data: text, parentNode: null }),
    createElementNS: (_ns: string, tag: string) => makeEl(tag),
  });
  return makeEl("div");
})();

const root = createRoot(container as unknown as Element);

interface RecordedPressable {
  label: string;
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (v: string) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
}

function flattenText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return flattenText(props?.children);
  }
  return "";
}

const openedUrls: string[] = [];

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  Linking: {
    openURL: async (url: string) => {
      openedUrls.push(url);
      return true;
    },
  },
  Switch: () => null,
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  Text: ({ children }: { children?: ReactNode }) => {
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  TextInput: ({
    placeholder,
    value,
    onChangeText,
  }: {
    placeholder?: string;
    value?: string;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({ placeholder: placeholder ?? "", value: value ?? "", onChangeText });
    return null;
  },
}));

const fakeStrings = {
  failedSubmitResponse: "Failed to submit",
  terminalPermissionPending: "Permission pending",
  deny: "Deny",
  allow: "Allow",
  always: "Always",
  confirmationRequired: "Confirm",
  apiKeyRequestBadge: "API Key Request",
  envLabel: "ENV",
  pasteKeyPlaceholder: "Paste API key",
  cancel: "Cancel",
  save: "Save",
  agentQuestionBadge: "Question",
  typeAnswerPlaceholder: "Type answer",
  skip: "Skip",
  submit: "Submit",
  pickOrTypeAnswerError: "Pick or type an answer",
  inputFormBadge: "Input Form",
  yes: "Yes",
  no: "No",
  fieldRequiredError: "Field required",
  connectServiceBadge: "Connect Service",
  saveAndConnect: "Save & Connect",
  bearerTokenLabel: "Bearer Token",
  saveToken: "Save Token",
  pasteCallbackPrompt: "Paste OAuth callback URL",
  completeOAuthBtn: "Complete OAuth",
  hideManualToken: "Hide Manual Token",
  orEnterTokenManually: "Enter Token Manually",
  hideOAuthConfig: "Hide Config",
  editOAuthAppConfig: "Edit Config",
  waitingBrowserLogin: "Waiting for browser...",
  saveAndSignIn: "Save & Sign In",
  signInBrowserOAuth: "Sign In Browser OAuth",
  enterClientIdFirst: "Enter Client ID first",
  mcpOAuthSignInFailed: "OAuth sign-in failed",
  mcpOAuthTimeout: "OAuth timed out",
};

const fakeI18n = {
  language: "en" as const,
  strings: fakeStrings,
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
};

mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

mock.module("../src/theme", () => ({
  useHorizonPalette: () => ({
    mode: "dark",
    card: "#111827",
    surface: "#0B0F19",
    sky: "#38BDF8",
    amber: "#F59E0B",
    emerald: "#10B981",
    danger: "#EF4444",
    accentSoft: "#60A5FA",
    borderStrong: "#374151",
    text: "#F9FAFB",
    textSecondary: "#D1D5DB",
    textSubtle: "#6B7280",
    dockActiveBg: "#3B9EFF",
    dockActiveFg: "#FFFFFF",
  }),
}));

mock.module("../src/utils/oauthRedirect", () => ({
  resolveMobileOAuthRedirectUri: ({ providedRedirectUri }: { providedRedirectUri?: string }) =>
    providedRedirectUri ?? "https://host.example/api/connectors/oauth/callback",
}));

mock.module("../src/components/AppPinLockGate", () => ({
  useOptionalAppPinLock: () => null,
}));

mock.module("../src/components/agents/shared", () => ({
  isAdminPinRequiredError: (err: unknown) =>
    /admin pin|403/i.test(err instanceof Error ? err.message : String(err ?? "")),
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
}));

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: () => {},
  MotionEntrance: ({ children }: { children?: ReactNode }) => {
    resetRecorded();
    return children ?? null;
  },
  MotionPressable: ({
    children,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({ label: flattenText(children), disabled, onPress });
    return children ?? null;
  },
}));

const pendingResolve1 = Promise.withResolvers<void>();
const pendingResolve2 = Promise.withResolvers<void>();
const pendingStartMcp = Promise.withResolvers<void>();
const pendingConfigGoogle = Promise.withResolvers<void>();
const pendingStartGoogle = Promise.withResolvers<void>();
const pendingManualComplete = Promise.withResolvers<void>();

const counts = {
  startMcpOAuth: 0,
  configureGoogle: 0,
  startGoogleOAuthA: 0,
  startGoogleOAuthB: 0,
  completeManual: 0,
};

function makeClient(host: "A" | "B") {
  return {
    startMcpOAuth: async () => {
      counts.startMcpOAuth += 1;
      if (scenario === "conn-mcp-oauth-cancel-aborts-open-url" || scenario === "conn-mcp-oauth-double-tap") {
        await pendingStartMcp.promise;
      }
      return { flowId: `mcp-flow-${host}`, authUrl: `https://oauth.example/mcp/${host}` };
    },
    getMcpOAuthFlow: async () => ({ status: "pending" }),
    toggleMcpServer: async () => null,
    configureGoogleWorkspace: async () => {
      counts.configureGoogle += 1;
      if (
        (scenario === "conn-connector-oauth-config-host-switch" ||
          scenario === "conn-connector-oauth-double-tap") &&
        host === "A"
      ) {
        await pendingConfigGoogle.promise;
      }
      return { connected: false };
    },
    configureLinkedIn: async () => ({ connected: false }),
    startGoogleWorkspaceOAuth: async () => {
      if (host === "A") counts.startGoogleOAuthA += 1;
      else counts.startGoogleOAuthB += 1;
      if (scenario === "conn-connector-oauth-double-tap" && host === "A") {
        await pendingStartGoogle.promise;
      }
      return {
        flowId: `g-flow-${host}`,
        status: "pending",
        authUrl: `https://accounts.google.example/${host}`,
      };
    },
    startLinkedInOAuth: async () => ({
      flowId: `li-flow-${host}`,
      status: "pending",
      authUrl: `https://linkedin.example/${host}`,
    }),
    getConnectorOAuthFlow: async () => ({ flowId: `g-flow-${host}`, status: "pending" }),
    cancelConnectorOAuth: async () => ({ ok: true }),
    completeConnectorOAuth: async () => {
      counts.completeManual += 1;
      if (scenario === "conn-manual-callback-stale-cancel-and-double-tap") {
        await pendingManualComplete.promise;
      }
      return { flowId: `g-flow-${host}`, status: "completed" };
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");

let currentHostCtx = {
  host: { id: "host-A", url: "https://host-a.example" },
  client: clientA as unknown,
  sessionAdminPin: "",
  setSessionAdminPin: (_pin: string) => {},
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostCtx,
}));

function findButton(fragment: string): RecordedPressable {
  const found = recorded.pressables.find((p) => p.label.includes(fragment));
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
    );
  }
  return found;
}

function findInput(placeholderFragment: string): RecordedInput {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholderFragment));
  if (!found) {
    throw new Error(
      `Input not found: ${placeholderFragment}; available=${recorded.inputs.map((i) => i.placeholder).join(" | ")}`,
    );
  }
  return found;
}

async function flush(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function main() {
  const { MobileInteractionCard } = await import("../src/components/MobileInteractionCard");

  const resolvedPayloads: ResolveInteractionInput[] = [];

  const renderCard = (
    request: InteractionRequest,
    onResolve: (input: ResolveInteractionInput) => Promise<void>,
    hostId: "A" | "B" = "A",
  ) => {
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: `host-${hostId}`, url: `https://host-${hostId.toLowerCase()}.example` },
      client: hostId === "A" ? clientA : clientB,
    };
    act(() => {
      root.render(<MobileInteractionCard request={request} onResolve={onResolve} />);
    });
  };

  // --- MobileInteractionCard scenarios ---
  if (scenario === "inter-double-tap-permission") {
    const req = {
      id: "perm-1",
      kind: "permission",
      agentId: "ag-1",
      status: "pending",
      toolName: "run_shell",
      actionSummary: "Run build",
      allowAlways: true,
    } as InteractionRequest;
    renderCard(req, async (input) => {
      resolvedPayloads.push(input);
      await pendingResolve1.promise;
    });
    const allowBtn = findButton("Allow");
    act(() => {
      allowBtn.onPress?.();
      allowBtn.onPress?.();
    });
    pendingResolve1.resolve();
    await flush();
    console.log(JSON.stringify({ resolveCalls: resolvedPayloads.length }));
    return;
  }

  if (scenario === "inter-double-tap-api-key") {
    const req = {
      id: "key-1",
      kind: "request_api_key",
      agentId: "ag-1",
      status: "pending",
      keyName: "OPENAI_API_KEY",
    } as InteractionRequest;
    renderCard(req, async (input) => {
      resolvedPayloads.push(input);
      await pendingResolve1.promise;
    });
    act(() => findInput("pasteKeyPlaceholder").onChangeText?.("sk-test-123"));
    const saveBtn = findButton("Save");
    act(() => {
      saveBtn.onPress?.();
      saveBtn.onPress?.();
    });
    pendingResolve1.resolve();
    await flush();
    console.log(JSON.stringify({ resolveCalls: resolvedPayloads.length }));
    return;
  }

  if (scenario === "inter-stale-reject-on-request-switch") {
    const req1 = {
      id: "perm-1",
      kind: "permission",
      agentId: "ag-1",
      status: "pending",
      toolName: "run_shell",
      actionSummary: "Req 1",
    } as InteractionRequest;
    const req2 = {
      id: "perm-2",
      kind: "permission",
      agentId: "ag-1",
      status: "pending",
      toolName: "run_shell",
      actionSummary: "Req 2",
    } as InteractionRequest;
    const onResolve = async (input: ResolveInteractionInput) => {
      if (input.interactionId === "perm-1") {
        await pendingResolve1.promise;
        throw new Error("Req 1 expired error");
      }
      await pendingResolve2.promise;
    };
    renderCard(req1, onResolve);
    act(() => findButton("Allow").onPress?.());
    // Switch to req2 and start submitting req2
    renderCard(req2, onResolve);
    await flush();
    act(() => findButton("Allow").onPress?.());
    await flush();
    // Now req1 rejects late!
    pendingResolve1.resolve();
    await flush();
    const hasReq1ErrorOnReq2 = recorded.texts.some((t) => t.includes("Req 1 expired error"));
    const req2AllowStillDisabled = Boolean(findButton("Allow").disabled);
    pendingResolve2.resolve();
    await flush();
    console.log(JSON.stringify({ hasReq1ErrorOnReq2, req2AllowStillDisabled }));
    return;
  }

  if (scenario === "inter-reset-secrets-on-request-switch") {
    const req1 = {
      id: "key-1",
      kind: "request_api_key",
      agentId: "ag-1",
      status: "pending",
      keyName: "KEY_ONE",
    } as InteractionRequest;
    const req2 = {
      id: "key-2",
      kind: "request_api_key",
      agentId: "ag-1",
      status: "pending",
      keyName: "KEY_TWO",
    } as InteractionRequest;
    renderCard(req1, async () => {
      throw new Error("Invalid key 1");
    });
    act(() => findInput("pasteKeyPlaceholder").onChangeText?.("secret-key-1"));
    act(() => findButton("Save").onPress?.());
    await flush();
    renderCard(req2, async () => {});
    await flush();
    console.log(
      JSON.stringify({
        secretValueOnReq2: findInput("pasteKeyPlaceholder").value,
        hasErrorOnReq2: recorded.texts.some((t) => t.includes("Invalid key 1")),
      }),
    );
    return;
  }

  if (scenario === "inter-active-happy-path") {
    renderCard(
      {
        id: "p-ok",
        kind: "permission",
        agentId: "ag-1",
        status: "pending",
        toolName: "run_shell",
        actionSummary: "Deploy",
        allowAlways: true,
      } as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findButton("Always").onPress?.());
    await flush();
    const permResolved = resolvedPayloads.some((p) => p.interactionId === "p-ok" && p.alwaysAllow === true);

    renderCard(
      {
        id: "q-ok",
        kind: "ask_user",
        agentId: "ag-1",
        status: "pending",
        title: "Choose env",
        questions: [{ id: "env", question: "Target?", options: [{ label: "staging" }, { label: "prod" }] }],
      } as unknown as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findButton("staging").onPress?.());
    act(() => findButton("Submit").onPress?.());
    await flush();
    const askUserResolved = resolvedPayloads.some(
      (p) => p.interactionId === "q-ok" && (p.answers as Record<string, unknown>)?.env === "staging",
    );

    renderCard(
      {
        id: "ui-ok",
        kind: "ask_ui",
        agentId: "ag-1",
        status: "pending",
        title: "Config",
        fields: [{ id: "limit", label: "Limit", type: "number", required: true, placeholder: "Max items" }],
      } as unknown as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findInput("Max items").onChangeText?.("42"));
    act(() => findButton("Submit").onPress?.());
    await flush();
    const uiEntry = resolvedPayloads.find((p) => p.interactionId === "ui-ok");
    const askUiNumberParsed = (uiEntry?.answers as Record<string, unknown>)?.limit ?? null;

    console.log(JSON.stringify({ permResolved, askUserResolved, askUiNumberParsed }));
    return;
  }

  // --- MobileConnectServiceCard scenarios ---
  if (scenario === "conn-parent-rerender-preserves-drafts-and-oauth") {
    const makeSecretsReq = () =>
      ({
        id: "req-sec-1",
        kind: "connect_service",
        serviceKind: "mcp_secrets",
        agentId: "ag-1",
        status: "pending",
        title: "Connect Notion",
        configured: false,
        requiredKeys: [
          { key: "NOTION_KEY", label: "Notion Key", secret: true, placeholder: "Notion Secret" },
        ],
      }) as unknown as InteractionRequest;

    renderCard(makeSecretsReq(), async () => {});
    act(() => findInput("Notion Secret").onChangeText?.("sk-typed-in-progress"));
    // Parent re-renders with a NEW object & NEW requiredKeys array for the SAME request.id
    renderCard(makeSecretsReq(), async () => {});
    await flush();
    const secretValueAfterRerender = findInput("Notion Secret").value;

    // Now test google_workspace active flow preserved across parent re-render of same request.id
    const makeGoogleReq = () =>
      ({
        id: "req-g-1",
        kind: "connect_service",
        serviceKind: "google_workspace",
        agentId: "ag-1",
        status: "pending",
        title: "Connect Google",
        configured: true,
        requiredKeys: [],
      }) as unknown as InteractionRequest;

    renderCard(makeGoogleReq(), async () => {});
    act(() => findButton("Sign In Browser OAuth").onPress?.());
    await flush();
    renderCard(makeGoogleReq(), async () => {});
    await flush();
    const manualCallbackVisibleAfterRerender = recorded.inputs.some((i) =>
      i.placeholder.includes("oauth/callback"),
    );

    console.log(JSON.stringify({ secretValueAfterRerender, manualCallbackVisibleAfterRerender }));
    return;
  }

  if (scenario === "conn-switch-resets-client-id-and-secret") {
    const makeGoogleReq = (id: string) =>
      ({
        id,
        kind: "connect_service",
        serviceKind: "google_workspace",
        agentId: "ag-1",
        status: "pending",
        title: `Connect Google ${id}`,
        configured: false,
        requiredKeys: [],
      }) as unknown as InteractionRequest;

    renderCard(makeGoogleReq("req-g-1"), async () => {}, "A");
    act(() => findInput("OAuth Client ID").onChangeText?.("cid-host-A"));
    act(() => findInput("OAuth Client Secret").onChangeText?.("csec-host-A"));
    // Switch to Host B / req-g-2
    renderCard(makeGoogleReq("req-g-2"), async () => {}, "B");
    await flush();
    console.log(
      JSON.stringify({
        clientIdAfterSwitch: findInput("OAuth Client ID").value,
        clientSecretAfterSwitch: findInput("OAuth Client Secret").value,
        activeFlowVisibleAfterSwitch: recorded.inputs.some((i) => i.placeholder.includes("oauth/callback")),
        pinPromptVisibleAfterSwitch: recorded.inputs.some((i) => i.placeholder === "Admin PIN"),
      }),
    );
    return;
  }

  if (scenario === "conn-mcp-oauth-cancel-aborts-open-url") {
    const req = {
      id: "req-mcp-1",
      kind: "connect_service",
      serviceKind: "mcp_oauth",
      serverId: "srv-1",
      agentId: "ag-1",
      status: "pending",
      title: "Sign in MCP",
      configured: true,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    renderCard(req, async (input) => {
      resolvedPayloads.push(input);
    });
    act(() => findButton("Sign In Browser OAuth").onPress?.());
    act(() => findButton("Cancel").onPress?.());
    await flush();
    pendingStartMcp.resolve();
    await flush();
    console.log(JSON.stringify({ openedUrls, resolveCalls: resolvedPayloads }));
    return;
  }

  if (scenario === "conn-mcp-oauth-double-tap") {
    const req = {
      id: "req-mcp-2",
      kind: "connect_service",
      serviceKind: "mcp_oauth",
      serverId: "srv-1",
      agentId: "ag-1",
      status: "pending",
      title: "Sign in MCP",
      configured: true,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    renderCard(req, async () => {});
    const btn = findButton("Sign In Browser OAuth");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    // Cancel after releasing so the 1500ms polling loop doesn't run
    act(() => findButton("Cancel").onPress?.());
    pendingStartMcp.resolve();
    await flush();
    console.log(JSON.stringify({ startMcpOAuthCalls: counts.startMcpOAuth }));
    return;
  }

  if (scenario === "conn-connector-oauth-config-host-switch") {
    const reqA = {
      id: "req-g-a",
      kind: "connect_service",
      serviceKind: "google_workspace",
      agentId: "ag-1",
      status: "pending",
      title: "Google A",
      configured: false,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    const reqB = {
      id: "req-g-b",
      kind: "connect_service",
      serviceKind: "google_workspace",
      agentId: "ag-1",
      status: "pending",
      title: "Google B",
      configured: false,
      requiredKeys: [],
    } as unknown as InteractionRequest;

    renderCard(reqA, async () => {}, "A");
    act(() => findInput("OAuth Client ID").onChangeText?.("cid-a"));
    act(() => findInput("OAuth Client Secret").onChangeText?.("csec-a"));
    act(() => findButton("Save & Sign In").onPress?.());

    renderCard(reqB, async () => {}, "B");
    await flush();
    act(() => findInput("OAuth Client Secret").onChangeText?.("host-b-secret"));
    pendingConfigGoogle.resolve();
    await flush();
    const secretInput = recorded.inputs.find((i) => i.placeholder === "OAuth Client Secret");
    console.log(
      JSON.stringify({
        startGoogleOAuthCallsOnA: counts.startGoogleOAuthA,
        openedUrls,
        hostBClientSecret: secretInput?.value ?? null,
      }),
    );
    return;
  }

  if (scenario === "conn-connector-oauth-double-tap") {
    const req = {
      id: "req-g-dt",
      kind: "connect_service",
      serviceKind: "google_workspace",
      agentId: "ag-1",
      status: "pending",
      title: "Google DT",
      configured: false,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    renderCard(req, async () => {}, "A");
    act(() => findInput("OAuth Client ID").onChangeText?.("cid-a"));
    const btn = findButton("Save & Sign In");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    pendingConfigGoogle.resolve();
    await flush();
    act(() => findButton("Cancel").onPress?.());
    pendingStartGoogle.resolve();
    await flush();
    console.log(
      JSON.stringify({
        configureGoogleCalls: counts.configureGoogle,
        startGoogleOAuthCalls: counts.startGoogleOAuthA,
      }),
    );
    return;
  }

  if (scenario === "conn-manual-callback-stale-cancel-and-double-tap") {
    const req = {
      id: "req-g-man",
      kind: "connect_service",
      serviceKind: "google_workspace",
      agentId: "ag-1",
      status: "pending",
      title: "Google Manual",
      configured: true,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    renderCard(
      req,
      async (input) => {
        resolvedPayloads.push(input);
      },
      "A",
    );
    act(() => findButton("Sign In Browser OAuth").onPress?.());
    await flush();
    act(() => findInput("oauth/callback").onChangeText?.("https://host-a.example/callback?code=abc"));
    const completeBtn = findButton("Complete OAuth");
    act(() => {
      completeBtn.onPress?.();
      completeBtn.onPress?.();
    });
    // Cancel while manual completion is in flight (must also be unblocked or test switching request!)
    renderCard({ ...req, id: "req-g-other" } as InteractionRequest, async () => {}, "B");
    await flush();
    pendingManualComplete.resolve();
    await flush();
    console.log(
      JSON.stringify({
        completeManualCalls: counts.completeManual,
        approvedResolutions: resolvedPayloads.filter((p) => p.approved === true).length,
      }),
    );
    return;
  }

  if (scenario === "conn-submit-double-tap") {
    const req = {
      id: "req-sec-dt",
      kind: "connect_service",
      serviceKind: "mcp_secrets",
      agentId: "ag-1",
      status: "pending",
      title: "Connect Notion",
      configured: false,
      requiredKeys: [{ key: "KEY", label: "Key", secret: true, placeholder: "Enter KEY" }],
    } as unknown as InteractionRequest;
    renderCard(req, async (input) => {
      resolvedPayloads.push(input);
      await pendingResolve1.promise;
    });
    act(() => findInput("Enter KEY").onChangeText?.("val-1"));
    const saveBtn = findButton("Save & Connect");
    act(() => {
      saveBtn.onPress?.();
      saveBtn.onPress?.();
    });
    pendingResolve1.resolve();
    await flush();
    console.log(JSON.stringify({ resolveCalls: resolvedPayloads.length }));
    return;
  }

  if (scenario === "conn-stale-403-on-host-switch") {
    const reqA = {
      id: "req-sec-a",
      kind: "connect_service",
      serviceKind: "mcp_secrets",
      agentId: "ag-1",
      status: "pending",
      title: "Connect A",
      configured: false,
      requiredKeys: [{ key: "KEY", label: "Key", secret: true, placeholder: "Enter KEY" }],
    } as unknown as InteractionRequest;
    const reqB = {
      id: "req-g-b",
      kind: "connect_service",
      serviceKind: "google_workspace",
      agentId: "ag-1",
      status: "pending",
      title: "Connect B",
      configured: true,
      requiredKeys: [],
    } as unknown as InteractionRequest;
    renderCard(
      reqA,
      async () => {
        await pendingResolve1.promise;
        throw new Error("403 ADMIN_PIN_REQUIRED");
      },
      "A",
    );
    act(() => findInput("Enter KEY").onChangeText?.("val-a"));
    act(() => findButton("Save & Connect").onPress?.());
    renderCard(reqB, async () => {}, "B");
    await flush();
    pendingResolve1.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hasPinPromptOnHostB: recorded.inputs.some((i) => i.placeholder === "Admin PIN"),
        hasErrorOnHostB: recorded.texts.some((t) => t.includes("403 ADMIN_PIN_REQUIRED")),
      }),
    );
    return;
  }

  if (scenario === "conn-active-happy-path") {
    renderCard(
      {
        id: "c-sec",
        kind: "connect_service",
        serviceKind: "mcp_secrets",
        agentId: "ag-1",
        status: "pending",
        title: "Secrets",
        configured: false,
        requiredKeys: [{ key: "API_TOKEN", label: "API Token", secret: true, placeholder: "API Token" }],
      } as unknown as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findInput("API Token").onChangeText?.("tok-ok"));
    act(() => findButton("Save & Connect").onPress?.());
    await flush();
    const mcpSecretsResolved = resolvedPayloads.some(
      (p) => p.interactionId === "c-sec" && (p.answers as Record<string, string>)?.API_TOKEN === "tok-ok",
    );

    renderCard(
      {
        id: "c-tok",
        kind: "connect_service",
        serviceKind: "mcp_oauth",
        serverId: "srv-1",
        allowManualToken: true,
        agentId: "ag-1",
        status: "pending",
        title: "MCP Manual Token",
        configured: false,
        requiredKeys: [],
      } as unknown as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findButton("Enter Token Manually").onPress?.());
    act(() => findInput("Bearer").onChangeText?.("ntn_secret_123"));
    act(() => findButton("Save Token").onPress?.());
    await flush();
    const manualTokenResolved = resolvedPayloads.some(
      (p) => p.interactionId === "c-tok" && p.secretValue === "ntn_secret_123",
    );

    renderCard(
      {
        id: "c-g",
        kind: "connect_service",
        serviceKind: "google_workspace",
        agentId: "ag-1",
        status: "pending",
        title: "Google Workspace",
        configured: false,
        requiredKeys: [],
      } as unknown as InteractionRequest,
      async (input) => {
        resolvedPayloads.push(input);
      },
    );
    act(() => findInput("OAuth Client ID").onChangeText?.("cid-ok"));
    act(() => findButton("Save & Sign In").onPress?.());
    await flush();
    act(() => findInput("oauth/callback").onChangeText?.("https://host-a.example/callback?code=ok"));
    act(() => findButton("Complete OAuth").onPress?.());
    await flush();
    const googleManualCompleted = resolvedPayloads.some(
      (p) => p.interactionId === "c-g" && p.approved === true,
    );

    console.log(JSON.stringify({ mcpSecretsResolved, manualTokenResolved, googleManualCompleted }));
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
