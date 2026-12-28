// Isolate React Native mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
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

const recorded: {
  pressables: Array<{ label: string; disabled?: boolean; onPress?: () => void }>;
  inputs: Array<{ placeholder: string; value: string; onChangeText?: (v: string) => void }>;
  texts: string[];
} = { pressables: [], inputs: [], texts: [] };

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
    const props = (node as { props?: { children?: ReactNode; name?: unknown } }).props;
    const childText = flattenText(props?.children);
    if (childText) return childText;
    return typeof props?.name === "string" ? props.name : "";
  }
  return "";
}

const isVaultScenario = scenario.startsWith("vault-");
const cardMarker = { __vaultCard: true };

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ActivityIndicator: () => null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === cardMarker) {
      resetRecorded();
    }
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  Pressable: ({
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

const fakeI18n = {
  language: "en" as const,
  strings: {},
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
};
mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

mock.module("../src/components/MobileBrandIcon", () => ({
  MobileBrandIcon: () => null,
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: ({ name }: { name: string }) => name,
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
}));

mock.module("../src/components/agents/shared", () => ({
  isAdminPinRequiredError: (err: unknown) =>
    /admin pin|403/i.test(err instanceof Error ? err.message : String(err ?? "")),
}));

mock.module("../src/utils/chatHelpers", () => ({
  confirmDestructiveAction: (_title: string, _body: string, _strings: unknown, onConfirm: () => void) => {
    onConfirm();
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  MotionEntrance: ({ children }: { children?: ReactNode }) => {
    if (!isVaultScenario) resetRecorded();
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

mock.module("../src/components/KeyboardSheetModal", () => ({
  KeyboardSheetModal: ({
    visible,
    header,
    children,
  }: {
    visible: boolean;
    header?: ReactNode;
    children?: ReactNode;
  }) => (visible ? [header, children] : null),
}));

const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();

const pinUpdates: string[] = [];
const counts = {
  saveKey: 0,
  addVault: 0,
  deleteVault: 0,
  clearAudit: 0,
};

function makeClient(host: string) {
  let vaultStore = [
    { id: `v-${host}-1`, label: `Secret ${host}`, itemType: "api-key", domain: `${host}.dev` },
  ];
  let credStore = [{ providerId: "openai", hasApiKey: host === "A" }];
  let auditCleared = false;

  return {
    listProviderCredentials: async () => {
      if (scenario === "vault-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "vault-host-switch-reset" && host === "B") await pendingB.promise;
      return [...credStore];
    },
    listVaultItems: async () => {
      if (scenario === "vault-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "vault-host-switch-reset" && host === "B") await pendingB.promise;
      return [...vaultStore];
    },
    saveProviderCredential: async (input: { providerId: string }) => {
      counts.saveKey += 1;
      if (
        (scenario === "vault-save-key-host-switch" || scenario === "vault-save-key-double-tap") &&
        host === "A"
      ) {
        await pendingA.promise;
      }
      credStore = [{ providerId: input.providerId, hasApiKey: true }];
      return { ok: true };
    },
    createVaultItem: async (input: { label: string }) => {
      counts.addVault += 1;
      if (
        (scenario === "vault-add-secret-double-tap" || scenario === "vault-add-secret-host-switch") &&
        host === "A"
      ) {
        await pendingA.promise;
        if (scenario === "vault-add-secret-host-switch") {
          throw new Error("Admin PIN required (403)");
        }
      }
      vaultStore = [
        { id: `v-new-${counts.addVault}`, label: input.label, itemType: "api-key", domain: "" },
        ...vaultStore,
      ];
      return { id: `v-new-${counts.addVault}` };
    },
    deleteVaultItem: async (id: string) => {
      counts.deleteVault += 1;
      if (scenario === "vault-delete-double-tap") {
        await pendingA.promise;
      }
      vaultStore = vaultStore.filter((v) => v.id !== id);
      return true;
    },
    listAuditLogs: async (opts?: { category?: string }) => {
      const cat = opts?.category ?? "all";
      if (scenario === "audit-filter-out-of-order" && cat === "all") {
        await pendingA.promise;
      }
      if (scenario === "audit-load-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "audit-host-switch-reset" && host === "B") {
        await pendingB.promise;
      }
      if (auditCleared) return { logs: [], total: 0 };
      return {
        logs: [
          {
            id: `log-${host}-${cat}`,
            action: `ACTION:${host}:${cat}`,
            category: cat === "all" ? "security" : cat,
            actor: "owner",
            detail: `Detail ${host} ${cat}`,
            timestamp: "2026-12-28T00:00:00Z",
          },
        ],
        total: 1,
      };
    },
    clearAuditLogs: async () => {
      counts.clearAudit += 1;
      if (
        scenario === "audit-clear-host-switch-pin-leak" ||
        scenario === "audit-clear-error-host-switch-pin-wipe" ||
        scenario === "audit-clear-double-tap-and-ok"
      ) {
        if (host === "A") {
          await pendingA.promise;
          if (scenario === "audit-clear-error-host-switch-pin-wipe") {
            throw new Error("Admin PIN required (403)");
          }
        }
      }
      auditCleared = true;
      return 1;
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");
const palette = {
  text: "#fff",
  textMuted: "#888",
  textSubtle: "#666",
  surface: "#111",
  card: "#222",
  border: "#333",
  accent: "#09f",
  accentSoft: "#09f2",
  emerald: "#0f8",
  amber: "#fa0",
  danger: "#f00",
} as never;
const auditStrings = {
  settingsAuditTitle: "Audit Log",
  settingsAuditDesc: "Audit entries",
  settingsAuditEmpty: "No audit logs",
  settingsAuditModalTitle: "Audit Modal",
  settingsAuditFilterAll: "All",
  settingsAuditCatSecurity: "Security",
  settingsAuditCatPermission: "Permission",
  settingsAuditCatVault: "Vault",
  settingsAuditCatTool: "Tool",
  settingsAuditCatProvider: "Provider",
  settingsAuditCatBridge: "Bridge",
  settingsAuditRefreshBtn: "Refresh",
  settingsAuditClearBtn: "Clear Logs",
  settingsAuditClearConfirmTitle: "Clear?",
  settingsAuditClearConfirmBody: "Clear all?",
  settingsAuditLoadFailed: "Audit load failed",
  settingsAuditClearFailed: "Audit clear failed",
  settingsAuditPinPromptLabel: "Audit PIN required",
  loading: "Loading...",
  close: "Close",
} as never;
const auditStyles = {
  card: {},
  rowBetween: {},
  cardEyebrow: {},
  pillBtn: {},
  pillBtnText: {},
  muted: {},
  accountRow: {},
  accountEmail: {},
  policyBadge: {},
  policyBadgeText: {},
  pageTitle: {},
  agentChipsRow: {},
  agentChip: {},
  agentChipActive: {},
  agentChipText: {},
  agentChipTextActive: {},
  pinActionRow: {},
  secondaryBtn: {},
  secondaryBtnText: {},
  policyNotice: {},
  errorBanner: {},
  errorBannerText: {},
  pinBox: {},
  pinInput: {},
  primaryCompactBtn: {},
  primaryCompactBtnText: {},
  disabled: {},
  kvSub: {},
} as never;

const { ProvidersVaultSection } = await import("../src/components/settings/ProvidersVaultSection");
const { AuditLogSection } = await import("../src/components/settings/AuditLogSection");

const saveSessionPin = (pin: string) => {
  pinUpdates.push(pin);
};

async function renderVault(client: ReturnType<typeof makeClient>, pin = "") {
  await act(async () => {
    root.render(
      <ProvidersVaultSection
        client={client as never}
        sessionAdminPin={pin}
        onSetSessionAdminPin={saveSessionPin}
        palette={palette}
        cardStyle={cardMarker}
      />,
    );
  });
}

async function renderAudit(client: ReturnType<typeof makeClient> | null, pin = "") {
  await act(async () => {
    root.render(
      <AuditLogSection
        client={client as never}
        sessionAdminPin={pin}
        palette={palette}
        strings={auditStrings}
        styles={auditStyles}
        onSetSessionAdminPin={saveSessionPin}
      />,
    );
  });
}

function findPressable(match: string) {
  return [...recorded.pressables].reverse().find((p) => p.label.includes(match));
}

function findInput(match: string) {
  return [...recorded.inputs].reverse().find((i) => i.placeholder.includes(match));
}

async function click(match: string) {
  const btn = findPressable(match);
  if (!btn?.onPress) {
    throw new Error(
      `Button not found: ${match}; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
    );
  }
  await act(async () => {
    btn.onPress?.();
  });
}

async function typeInto(match: string, value: string) {
  const input = findInput(match);
  if (!input?.onChangeText) throw new Error(`Input not found: ${match}`);
  await act(async () => {
    input.onChangeText?.(value);
  });
}

const snapshot = () => ({
  texts: [...recorded.texts],
  apiKeyInput: findInput("API key for")?.value ?? null,
  vaultLabelInput: findInput("Secret label")?.value ?? null,
  vaultSecretInput: findInput("Secret value")?.value ?? null,
  pinInput: findInput("PIN")?.value ?? null,
});

const result: Record<string, unknown> = {};

if (scenario === "vault-host-switch-reset") {
  await renderVault(clientA, "pin-A");
  await typeInto("API key for", "sk-secret-A");
  await typeInto("Secret label", "Label A");
  await typeInto("Secret value", "Val A");
  result.onA = snapshot();
  await renderVault(clientB, "");
  result.onBPending = snapshot();
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "vault-load-host-switch") {
  await renderVault(clientA);
  await renderVault(clientB);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-save-key-host-switch") {
  await renderVault(clientA, "pin-A");
  await typeInto("API key for", "sk-key-A");
  await click("Save Key");
  await renderVault(clientB, "");
  await typeInto("API key for", "key-B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-save-key-double-tap") {
  await renderVault(clientA, "pin-A");
  await typeInto("API key for", "sk-dup");
  const btn = findPressable("Save Key");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-add-secret-double-tap") {
  await renderVault(clientA, "pin-A");
  await typeInto("Secret label", "Stripe");
  await typeInto("Secret value", "sk_live_test");
  const btn = findPressable("+ Vault");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-add-secret-host-switch") {
  await renderVault(clientA, "");
  await typeInto("Secret label", "Secret A");
  await typeInto("Secret value", "Val A");
  await click("+ Vault");
  await renderVault(clientB, "");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-delete-double-tap") {
  await renderVault(clientA, "pin-A");
  await click("trash");
  const btn = findPressable("Confirm");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "vault-ok") {
  await renderVault(clientA, "pin-A");
  await typeInto("API key for", "sk-ok");
  await click("Save Key");
  await typeInto("Secret label", "NewSec");
  await typeInto("Secret value", "val-ok");
  await click("+ Vault");
  result.after = snapshot();
} else if (scenario === "audit-filter-out-of-order") {
  await renderAudit(clientA, "pin-A");
  await click("settingsAuditViewBtn");
  await click("Security");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "audit-host-switch-reset") {
  await renderAudit(clientA, "pin-A");
  result.onA = snapshot();
  await renderAudit(clientB, "");
  result.onBPending = snapshot();
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "audit-load-host-switch") {
  await renderAudit(clientA, "pin-A");
  await renderAudit(clientB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "audit-clear-host-switch-pin-leak") {
  await renderAudit(clientA, "pin-A");
  await click("settingsAuditViewBtn");
  await click("Clear Logs");
  await renderAudit(clientB, "");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "audit-clear-error-host-switch-pin-wipe") {
  await renderAudit(clientA, "pin-A");
  await click("settingsAuditViewBtn");
  await click("Clear Logs");
  await renderAudit(clientB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "audit-clear-double-tap-and-ok") {
  await renderAudit(clientA, "pin-A");
  await click("settingsAuditViewBtn");
  const btn = findPressable("Clear Logs");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
}

await act(async () => {
  root.unmount();
});

console.log(JSON.stringify({ ...result, pinUpdates, counts }));
