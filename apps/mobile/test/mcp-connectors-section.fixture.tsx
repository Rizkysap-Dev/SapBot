// Isolate React Native and contract mocks from the other Mobile tests.
import { mock } from "bun:test";
import type {
  BitwardenConnectorStatus,
  GitHubConnectorStatus,
  GitHubDeviceFlowState,
  GoogleWorkspaceConnectorStatus,
  LinkedInConnectorStatus,
  McpServer,
} from "@sapbot/contracts";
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

// Capture setInterval callbacks deterministically so GitHub Device Flow polling can be driven without waiting 2s.
const activeIntervals = new Map<number, () => void>();
let nextIntervalId = 1;
(globalThis as unknown as { setInterval: unknown; clearInterval: unknown }).setInterval = (
  fn: () => void,
) => {
  const id = nextIntervalId++;
  activeIntervals.set(id, fn);
  return id;
};
(globalThis as unknown as { clearInterval: unknown }).clearInterval = (id: number) => {
  activeIntervals.delete(id);
};

function triggerIntervals() {
  for (const fn of [...activeIntervals.values()]) {
    fn();
  }
}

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
  onSubmitEditing?: () => void;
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

const cardMarker = { __mcpCard: true };
const openedUrls: string[] = [];

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  AppState: { addEventListener: () => ({ remove: noop }) },
  Linking: {
    openURL: async (url: string) => {
      openedUrls.push(url);
      return true;
    },
  },
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === cardMarker) resetRecorded();
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  TextInput: ({
    placeholder,
    value,
    onChangeText,
    onSubmitEditing,
  }: {
    placeholder?: string;
    value?: string;
    onChangeText?: (v: string) => void;
    onSubmitEditing?: () => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      onChangeText,
      onSubmitEditing,
    });
    return null;
  },
}));

mock.module("@sapbot/contracts", () => ({
  isGitHubConnectorConnected: (
    status: { ghAuthenticated?: boolean; authState?: string } | null | undefined,
  ) => {
    if (!status) return false;
    if (status.authState) return status.authState === "connected";
    return Boolean(status.ghAuthenticated);
  },
  REMOTE_OAUTH_MCP_PRESETS: [
    {
      id: "notion",
      name: "Notion Workspace",
      transport: "http",
      url: "https://mcp.notion.com/mcp",
      authMethod: "oauth",
    },
    {
      id: "sync-demo",
      name: "Connector Sync Demo",
      transport: "http",
      url: "https://sync.example/mcp",
      authMethod: "connector-sync",
    },
  ],
}));

const sessionPinUpdates: Array<{ host: string; pin: string }> = [];
let activeHost: "A" | "B" = "A";

mock.module("../src/context/HostContext", () => ({
  useHost: () => ({
    setSessionAdminPin: (pin: string) => {
      sessionPinUpdates.push({ host: activeHost, pin });
    },
  }),
}));

const fakeStrings = {
  waitingBrowserLogin: "Waiting for browser login...",
  signInBrowserOAuth: "Sign In Browser OAuth",
  cancel: "Cancel",
  close: "Close",
  mcpGitHubBrowserConnected: "GitHub connected via browser",
  mcpGitHubOAuthCancelled: "GitHub OAuth cancelled",
  mcpGitHubStartFailed: "GitHub start failed",
  mcpOAuthSignInFailed: "OAuth sign-in failed",
  mcpOAuthTimeout: "OAuth timed out",
  mcpConnectFailed: "Connector action failed",
  mcpBwEnterPasswordFirst: "Enter master password first",
};

const fakeI18n = {
  language: "en" as const,
  strings: fakeStrings,
  t: (
    keyOrEn: string,
    idOrParams?: string | Record<string, unknown>,
    maybeParams?: Record<string, unknown>,
  ) => {
    const params = typeof idOrParams === "object" && idOrParams !== null ? idOrParams : maybeParams;
    if (!params) return keyOrEn;
    let out = keyOrEn;
    for (const [k, v] of Object.entries(params)) {
      out = out.replace(`{${k}}`, String(v));
    }
    return out === keyOrEn ? `${keyOrEn}:${JSON.stringify(params)}` : out;
  },
};

mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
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

mock.module("../src/components/MobileBrandIcon", () => ({
  MobileBrandIcon: () => null,
}));

mock.module("../src/components/MobileMotion", () => ({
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

const pendingA = Promise.withResolvers<void>();
const pendingA2 = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();
const pendingRefresh1 = Promise.withResolvers<void>();
const pendingRefresh2 = Promise.withResolvers<void>();

const hostBGhPollFlowIds: string[] = [];
const counts = {
  createMcpA: 0,
  deleteMcpA: 0,
  probeMcpA: 0,
  startMcpOAuthA: 0,
  mcpOAuthPollA: 0,
  startGoogleOAuthA: 0,
};

function makeServer(overrides: Partial<McpServer> & { id: string; name: string }): McpServer {
  return {
    transport: "http",
    command: null,
    args: [],
    env: {},
    url: "https://mcp.example/http",
    headers: {},
    enabled: true,
    status: "connected",
    tools: [{ name: "ping", description: "Ping" }],
    oauthConnected: true,
    authMode: "oauth",
    lastError: null,
    ...overrides,
  } as McpServer;
}

function makeClient(host: "A" | "B") {
  let loadCalls = 0;
  let servers: McpServer[] = [
    makeServer({
      id: `srv-${host}`,
      name: `MCP Server ${host}`,
      oauthConnected: scenario !== "mcp-oauth-host-switch",
      status: scenario === "mcp-oauth-host-switch" ? "disconnected" : "connected",
    }),
  ];
  let ghStatus: GitHubConnectorStatus = {
    ghAuthenticated: true,
    patConfigured: false,
    login: `gh-user-${host.toLowerCase()}`,
    reposCount: host === "A" ? 5 : 12,
  } as GitHubConnectorStatus;
  let bwStatus: BitwardenConnectorStatus = {
    cliAvailable: true,
    unlocked: false,
    itemCount: 0,
  } as BitwardenConnectorStatus;
  let googleStatus: GoogleWorkspaceConnectorStatus = {
    connected: scenario === "disconnect-host-switch" || scenario === "active-host-happy-path",
    accountEmail: `${host.toLowerCase()}@company.example`,
    defaultRedirectUri: `https://host-${host.toLowerCase()}.example/oauth/google`,
  } as GoogleWorkspaceConnectorStatus;
  let linkedinStatus: LinkedInConnectorStatus = {
    connected: scenario === "active-host-happy-path",
    displayName: `LinkedIn ${host}`,
    email: `li-${host.toLowerCase()}@company.example`,
    defaultRedirectUri: `https://host-${host.toLowerCase()}.example/oauth/linkedin`,
  } as LinkedInConnectorStatus;

  return {
    listMcpServers: async () => {
      loadCalls += 1;
      const callNum = loadCalls;
      if (scenario === "host-switch-reset-secrets" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "stale-refresh-order" && host === "A") {
        if (callNum === 2) {
          await pendingRefresh1.promise;
          return [makeServer({ id: "srv-stale", name: "MCP Stale" })];
        }
        if (callNum === 3) {
          await pendingRefresh2.promise;
          return [makeServer({ id: "srv-fresh", name: "MCP Fresh" })];
        }
      }
      return [...servers];
    },
    getConnectorsStatus: async () => {
      const callNum = loadCalls;
      if (scenario === "host-switch-reset-secrets" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "stale-refresh-order" && host === "A") {
        if (callNum === 2) {
          await pendingRefresh1.promise;
          return {
            github: { ...ghStatus, login: "gh-stale" },
            bitwarden: bwStatus,
            googleWorkspace: googleStatus,
            linkedIn: linkedinStatus,
          };
        }
        if (callNum === 3) {
          await pendingRefresh2.promise;
          return {
            github: { ...ghStatus, login: "gh-fresh" },
            bitwarden: bwStatus,
            googleWorkspace: googleStatus,
            linkedIn: linkedinStatus,
          };
        }
      }
      return {
        github: ghStatus,
        bitwarden: bwStatus,
        googleWorkspace: googleStatus,
        linkedIn: linkedinStatus,
      };
    },
    startGitHubDeviceFlow: async (): Promise<GitHubDeviceFlowState> => {
      if (scenario === "github-start-in-flight-host-switch" && host === "A") {
        await pendingA.promise;
      }
      return {
        flowId: `flow-${host}`,
        status: "pending",
        userCode: host === "A" ? "ABCD-1234" : "WXYZ-9999",
        verificationUri: `https://github.example/login/${host}`,
      } as GitHubDeviceFlowState;
    },
    getGitHubDeviceFlow: async (flowId: string): Promise<GitHubDeviceFlowState> => {
      if (host === "B") hostBGhPollFlowIds.push(flowId);
      return {
        flowId,
        status: "pending",
        userCode: "ABCD-1234",
        verificationUri: "https://github.example/login/A",
      } as GitHubDeviceFlowState;
    },
    disconnectGitHubConnector: async () => {
      if (scenario === "disconnect-host-switch" && host === "A") {
        await pendingA2.promise;
      }
      ghStatus = { ...ghStatus, ghAuthenticated: false, patConfigured: false, login: undefined };
      return ghStatus;
    },
    unlockBitwarden: async () => {
      if (scenario === "bitwarden-unlock-host-switch" && host === "A") {
        await pendingA.promise;
      }
      bwStatus = {
        cliAvailable: true,
        unlocked: true,
        itemCount: host === "A" ? 42 : 7,
      } as BitwardenConnectorStatus;
      return bwStatus;
    },
    disconnectBitwarden: async () => {
      bwStatus = { cliAvailable: true, unlocked: false, itemCount: 0 } as BitwardenConnectorStatus;
      return bwStatus;
    },
    configureGoogleWorkspace: async () => {
      if (scenario === "connector-oauth-config-host-switch" && host === "A") {
        await pendingA.promise;
      }
      googleStatus = { ...googleStatus, connected: true, accountEmail: "a@company.example" };
      return googleStatus;
    },
    startGoogleWorkspaceOAuth: async () => {
      if (host === "A") counts.startGoogleOAuthA += 1;
      return { flowId: `g-flow-${host}`, authUrl: `https://accounts.google.example/${host}` };
    },
    disconnectGoogleWorkspace: async () => {
      if (scenario === "disconnect-host-switch" && host === "A") {
        await pendingA.promise;
      }
      googleStatus = { ...googleStatus, connected: false, accountEmail: undefined };
      return googleStatus;
    },
    configureLinkedIn: async () => linkedinStatus,
    startLinkedInOAuth: async () => ({
      flowId: `li-flow-${host}`,
      authUrl: `https://linkedin.example/${host}`,
    }),
    disconnectLinkedIn: async () => {
      linkedinStatus = { ...linkedinStatus, connected: false, displayName: undefined, email: undefined };
      return linkedinStatus;
    },
    getConnectorOAuthFlow: async () => ({ status: "completed" }),
    cancelConnectorOAuth: async () => ({ ok: true }),
    createMcpServer: async (input: { name: string; url?: string | null }) => {
      if (host === "A") counts.createMcpA += 1;
      if ((scenario === "preset-create-host-switch" || scenario === "preset-double-tap") && host === "A") {
        await pendingA.promise;
      }
      const created = makeServer({
        id: `srv-new-${host}-${counts.createMcpA}`,
        name: input.name,
        url: input.url ?? "https://mcp.example",
        oauthConnected: false,
        status: "disconnected",
      });
      servers = [created, ...servers];
      return created;
    },
    updateMcpServer: async () => null,
    probeMcpServer: async () => {
      if (host === "A") counts.probeMcpA += 1;
      return { ok: true };
    },
    startMcpOAuth: async () => {
      if (host === "A") counts.startMcpOAuthA += 1;
      if (scenario === "mcp-oauth-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "preset-double-tap" && host === "A") {
        throw new Error("stop-after-create");
      }
      return { flowId: `mcp-flow-${host}`, authUrl: `https://oauth.example/mcp/${host}` };
    },
    getMcpOAuthFlow: async () => {
      if (host === "A") counts.mcpOAuthPollA += 1;
      return { status: "completed" };
    },
    cancelMcpOAuth: async () => ({ ok: true }),
    toggleMcpServer: async () => null,
    disconnectMcpOAuth: async (id: string) => {
      servers = servers.map((s) =>
        s.id === id ? { ...s, oauthConnected: false, status: "disconnected" } : s,
      );
      return { ok: true };
    },
    deleteMcpServer: async (id: string) => {
      if (host === "A") counts.deleteMcpA += 1;
      if (scenario === "stale-403-pin-prompt-host-switch" && host === "A") {
        await pendingA.promise;
        throw new Error("403 ADMIN_PIN_REQUIRED");
      }
      if (scenario === "delete-mcp-double-tap" && host === "A") {
        await pendingA.promise;
      }
      servers = servers.filter((s) => s.id !== id);
      return { ok: true };
    },
  };
}

const palette = {
  emerald: "#10B981",
  amber: "#F59E0B",
  danger: "#EF4444",
  text: "#F9FAFB",
  textMuted: "#9CA3AF",
  surface: "#111827",
  borderStrong: "#374151",
} as unknown as import("../src/theme").HorizonPalette;

const styles = new Proxy(
  { card: cardMarker },
  {
    get: (target, prop) => (prop === "card" ? target.card : {}),
  },
) as unknown as import("../src/styles/settingsStyles").SettingsStyles;

function findButton(fragment: string, index = 0): RecordedPressable {
  const matches = recorded.pressables.filter((p) =>
    fragment === "Config" ? p.label === "Config" || p.label === "Atur" : p.label.includes(fragment),
  );
  const found = matches[index];
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}[${index}]; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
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
  const { McpConnectorsSection } = await import("../src/components/settings/McpConnectorsSection");
  const clientA = makeClient("A");
  const clientB = makeClient("B");

  const renderWith = (host: "A" | "B", pin: string | null = null) => {
    activeHost = host;
    const client = (host === "A"
      ? clientA
      : clientB) as unknown as import("../src/client").SapBotMobileClient;
    act(() => {
      root.render(
        <McpConnectorsSection client={client} sessionAdminPin={pin} palette={palette} styles={styles} />,
      );
    });
  };

  renderWith("A");
  await flush();

  if (scenario === "host-switch-reset-secrets") {
    // Open Bitwarden, Google Config, LinkedIn Config and type sensitive drafts
    act(() => findButton("Unlock Vault").onPress?.());
    act(() => findInput("Bitwarden Email").onChangeText?.("alice@host-a.example"));
    act(() => findInput("Master Password").onChangeText?.("super-secret-master-pw"));
    act(() => findInput("2FA Code").onChangeText?.("654321"));

    act(() => findButton("Config", 0).onPress?.());
    act(() => findInput("Google OAuth Client Secret").onChangeText?.("google-secret-A"));

    act(() => findButton("Config", 0).onPress?.());
    act(() => findInput("LinkedIn Client Secret").onChangeText?.("linkedin-secret-A"));

    // Start GitHub device flow so ABCD-1234 is displayed
    act(() => findButton("Re-authenticate").onPress?.());
    await flush();

    // Switch to Host B while Host B's load is pending
    renderWith("B");
    await flush();
    const textsAfterSwitch = [...recorded.texts];
    const hasPinPromptAfterSwitch = recorded.inputs.some((i) => i.placeholder === "Admin PIN");

    // Resolve Host B load, then reopen Bitwarden/Google/LinkedIn forms to inspect drafts
    pendingB.resolve();
    await flush();
    if (!recorded.inputs.some((i) => i.placeholder === "Master Password")) {
      act(() => findButton("Unlock Vault").onPress?.());
    }
    const bwEmailAfterReopen = findInput("Bitwarden Email").value;
    const bwPasswordAfterReopen = findInput("Master Password").value;
    const bwTwoFactorAfterReopen = findInput("2FA Code").value;

    if (!recorded.inputs.some((i) => i.placeholder === "Google OAuth Client Secret")) {
      act(() => findButton("Config", 0).onPress?.());
    }
    const googleSecretAfterReopen = findInput("Google OAuth Client Secret").value;

    if (!recorded.inputs.some((i) => i.placeholder === "LinkedIn Client Secret")) {
      act(() => findButton("Config", 0).onPress?.());
    }
    const linkedinSecretAfterReopen = findInput("LinkedIn Client Secret").value;

    console.log(
      JSON.stringify({
        textsAfterSwitch,
        hasPinPromptAfterSwitch,
        bwEmailAfterReopen,
        bwPasswordAfterReopen,
        bwTwoFactorAfterReopen,
        googleSecretAfterReopen,
        linkedinSecretAfterReopen,
      }),
    );
    return;
  }

  if (scenario === "stale-load-host-switch") {
    renderWith("B");
    await flush();
    pendingA.resolve();
    await flush();
    console.log(JSON.stringify({ texts: [...recorded.texts] }));
    return;
  }

  if (scenario === "stale-refresh-order") {
    act(() => findButton("Refresh").onPress?.());
    act(() => findButton("Refresh").onPress?.());
    pendingRefresh2.resolve();
    await flush();
    pendingRefresh1.resolve();
    await flush();
    console.log(JSON.stringify({ texts: [...recorded.texts] }));
    return;
  }

  if (scenario === "github-device-flow-host-switch") {
    act(() => findButton("Re-authenticate").onPress?.());
    await flush();
    renderWith("B");
    await flush();
    act(() => triggerIntervals());
    await flush();
    console.log(
      JSON.stringify({
        hostBGhPollFlowIds,
        hasHostACodeOnHostB: recorded.texts.some((t) => t.includes("ABCD-1234")),
      }),
    );
    return;
  }

  if (scenario === "github-start-in-flight-host-switch") {
    act(() => findButton("Re-authenticate").onPress?.());
    renderWith("B");
    await flush();
    pendingA.resolve();
    await flush();
    act(() => triggerIntervals());
    await flush();
    console.log(
      JSON.stringify({
        openedUrls,
        hostBGhPollFlowIds,
        hasHostACodeOnHostB: recorded.texts.some((t) => t.includes("ABCD-1234")),
      }),
    );
    return;
  }

  if (scenario === "mcp-oauth-host-switch") {
    act(() => findButton("Sign In Browser OAuth").onPress?.());
    renderWith("B");
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        openedUrls,
        hasCancelOAuthOnHostB: recorded.pressables.some((p) => p.label === "Cancel"),
        mcpOAuthPollCallsOnA: counts.mcpOAuthPollA,
      }),
    );
    return;
  }

  if (scenario === "connector-oauth-config-host-switch") {
    act(() => findButton("Config", 0).onPress?.());
    act(() => findInput("Google OAuth Client ID").onChangeText?.("gid-A"));
    act(() => findInput("Google OAuth Client Secret").onChangeText?.("gsec-A"));
    act(() => findButton("Sign In", 0).onPress?.());

    renderWith("B");
    await flush();
    if (!recorded.inputs.some((i) => i.placeholder === "Google OAuth Client Secret")) {
      act(() => findButton("Config", 0).onPress?.());
    }
    act(() => findInput("Google OAuth Client Secret").onChangeText?.("secret-for-host-B"));

    pendingA.resolve();
    await flush();
    const secretInput = recorded.inputs.find((i) => i.placeholder === "Google OAuth Client Secret");
    console.log(
      JSON.stringify({
        startGoogleOAuthCallsOnA: counts.startGoogleOAuthA,
        openedUrls,
        hostBGoogleSecretDraft: secretInput?.value ?? null,
        hostBTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "preset-create-host-switch") {
    act(() => findButton("+ Notion Workspace").onPress?.());
    renderWith("B");
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        startMcpOAuthCallsOnA: counts.startMcpOAuthA,
        openedUrls,
        hostBTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "preset-double-tap") {
    const btn = findButton("+ Notion Workspace");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(JSON.stringify({ createMcpCallsOnA: counts.createMcpA }));
    return;
  }

  if (scenario === "connector-sync-preset-releases-busy") {
    act(() => findButton("+ Connector Sync Demo").onPress?.());
    await flush();
    console.log(
      JSON.stringify({
        createMcpCallsOnA: counts.createMcpA,
        syncNoticeVisible: recorded.texts.some((t) => t.includes("mcpPresetSyncReady")),
        anyButtonStillDisabled: recorded.pressables.some((p) => Boolean(p.disabled)),
      }),
    );
    return;
  }

  if (scenario === "bitwarden-unlock-host-switch") {
    act(() => findButton("Unlock Vault").onPress?.());
    act(() => findInput("Master Password").onChangeText?.("pw-A"));
    act(() => findButton("Sign In & Unlock Bitwarden").onPress?.());

    renderWith("B");
    await flush();
    if (!recorded.inputs.some((i) => i.placeholder === "Master Password")) {
      act(() => findButton("Unlock Vault").onPress?.());
    }
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hostBShowsUnlocked: recorded.texts.some((t) => t.includes("Unlocked (42 login(s))")),
        hostBUnlockFormStillOpen: recorded.inputs.some((i) => i.placeholder === "Master Password"),
        hostBTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "disconnect-host-switch") {
    // Disconnect Google Workspace (index 2: MCP Disconnect is 0, GitHub Disconnect is 1, Google Disconnect is 2)
    const googleDiscBtn = findButton("Disconnect", 2);
    const ghDiscBtn = findButton("Disconnect", 1);
    act(() => {
      googleDiscBtn.onPress?.();
    });
    // Switch to Host B while Google disconnect on Host A is still in flight
    renderWith("B");
    await flush();
    pendingA.resolve();
    pendingA2.resolve();
    await flush();

    // Also test GitHub disconnect separately? Actually both Host A's Google & GitHub statuses are active on Host B!
    // Let's check Host B's Google & GitHub status
    void ghDiscBtn;
    console.log(
      JSON.stringify({
        hostBGoogleStillConnected: recorded.texts.some((t) => t.includes("b@company.example")),
        hostBGitHubStillConnected: recorded.texts.some((t) => t.includes("gh-user-b")),
        hostBTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "stale-403-pin-prompt-host-switch") {
    act(() => findButton("Delete").onPress?.());
    renderWith("B");
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hasPinPromptOnHostB: recorded.inputs.some((i) => i.placeholder === "Admin PIN"),
        hasErrorNoticeOnHostB: recorded.texts.some((t) => t.includes("403 ADMIN_PIN_REQUIRED")),
      }),
    );
    return;
  }

  if (scenario === "delete-mcp-double-tap") {
    const delBtn = findButton("Delete");
    act(() => {
      delBtn.onPress?.();
      delBtn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(JSON.stringify({ deleteMcpCallsOnA: counts.deleteMcpA }));
    return;
  }

  if (scenario === "active-host-happy-path") {
    act(() => {
      void findButton("Test").onPress?.();
    });
    await flush();
    const probedCount = counts.probeMcpA;

    // Disconnect MCP OAuth (0), then Delete MCP Server
    act(() => {
      findButton("Disconnect", 0).onPress?.();
    });
    await flush();
    const oauthDisconnected = recorded.texts.some((t) => t.includes("Disconnected OAuth"));

    act(() => {
      findButton("Delete").onPress?.();
    });
    await flush();
    const serverDeleted = !recorded.texts.includes("MCP Server A");

    // Unlock Bitwarden
    act(() => {
      findButton("Unlock Vault").onPress?.();
    });
    await flush();
    act(() => {
      findInput("Master Password").onChangeText?.("my-pw");
    });
    act(() => {
      findButton("Sign In & Unlock Bitwarden").onPress?.();
    });
    await flush();
    const bitwardenUnlocked = recorded.texts.some((t) => t.includes("Unlocked (42 login(s))"));

    // Disconnect Google Workspace (after MCP disconnect removed its Disconnect button, indices are: 0=GitHub, 1=Google, 2=LinkedIn)
    act(() => {
      findButton("Disconnect", 1).onPress?.();
    });
    await flush();
    const googleDisconnected = !recorded.texts.some((t) => t.includes("a@company.example"));

    // Now remaining Disconnect buttons: 0=GitHub, 1=LinkedIn
    act(() => {
      findButton("Disconnect", 1).onPress?.();
    });
    await flush();
    const linkedinDisconnected = !recorded.texts.some((t) => t.includes("LinkedIn A"));

    console.log(
      JSON.stringify({
        probedCount,
        oauthDisconnected,
        serverDeleted,
        bitwardenUnlocked,
        googleDisconnected,
        linkedinDisconnected,
      }),
    );
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
