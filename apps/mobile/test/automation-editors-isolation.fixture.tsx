// Isolate React Native, Host, and dialog mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { Agent, RoutineFlowLink, RoutineItem, Workflow } from "@sapbot/contracts";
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
  accessibilityLabel: string;
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (v: string) => void;
}

interface RecordedSwitch {
  value: boolean;
  onValueChange?: (v: boolean) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  switches: [] as RecordedSwitch[],
  texts: [] as string[],
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.switches.length = 0;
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

const confirmDialogs: Array<{ title: string; message: string; onConfirm: () => void }> = [];

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {
    alert: (
      title: string,
      message?: string,
      buttons?: Array<{ text?: string; style?: string; onPress?: () => void }>,
    ) => {
      const confirm = buttons?.find((b) => b.style !== "cancel");
      if (confirm?.onPress) {
        confirmDialogs.push({ title, message: message ?? "", onConfirm: confirm.onPress });
      }
    },
  },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  Switch: ({ value, onValueChange }: { value: boolean; onValueChange?: (v: boolean) => void }) => {
    recorded.switches.push({ value, onValueChange });
    return null;
  },
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => {
    recorded.pressables.push({
      label: flattenText(children) || accessibilityLabel || "",
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    });
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const text = flattenText(children);
    if (text) recorded.texts.push(text);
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
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      onChangeText,
    });
    return null;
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
  }) => {
    if (!visible) return null;
    resetRecorded();
    return (
      <>
        {header}
        {children}
      </>
    );
  },
}));

mock.module("../src/components/ExpandableTextArea", () => ({
  ExpandableTextArea: ({
    placeholder,
    value,
    onChangeText,
  }: {
    placeholder?: string;
    value: string;
    onChangeText: (v: string) => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value,
      onChangeText,
    });
    return null;
  },
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: ({
    disabled,
    onUnlocked,
  }: {
    disabled?: boolean;
    onUnlocked: (pin: string) => void;
  }) => {
    recorded.pressables.push({
      label: "Biometric Unlock",
      accessibilityLabel: "Biometric Unlock",
      disabled,
      onPress: () => onUnlocked("998877"),
    });
    return null;
  },
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: ({ name }: { name: string }) => name,
}));

mock.module("../src/theme", () => ({
  useHorizonPalette: () => ({
    mode: "dark",
    canvas: "#05060A",
    surface: "#11131B",
    surfaceActive: "#1E2436",
    card: "#161923",
    border: "#25293A",
    borderStrong: "#353B52",
    text: "#FFFFFF",
    textSecondary: "#C5CBE0",
    textMuted: "#9BA3B8",
    textSubtle: "#7A8298",
    accent: "#6C8CFF",
    accentSoft: "#8EA6FF",
    amber: "#F59E0B",
    emerald: "#10B981",
    danger: "#EF4444",
    sky: "#38BDF8",
    dockActiveBg: "#6C8CFF",
    dockActiveFg: "#FFFFFF",
  }),
}));

const mockI18nApi = {
  language: "en" as const,
  strings: {
    close: "Close",
    cancel: "Cancel",
    save: "Save",
    saving: "Saving...",
    hubSaveWithPinBtn: "Save with PIN",
    hubRoutineModalNewTitle: "New Routine",
    hubRoutineModalEditTitle: "Edit Routine",
    hubRoutineNameLabel: "Routine Name",
    hubRoutineNamePlaceholder: "Enter routine name",
    hubRoutineAgentLabel: "Agent",
    hubRoutinePromptLabel: "Prompt",
    hubRoutinePromptPlaceholder: "Enter routine prompt",
    hubRoutineScheduleTypeLabel: "Schedule",
    hubRoutineScheduleInterval: "Interval",
    hubRoutineScheduleCron: "Cron",
    hubRoutineIntervalLabel: "Interval minutes",
    hubRoutineCronLabel: "Cron expression",
    hubRoutineCronPlaceholder: "0 9 * * *",
    hubRoutineActiveSwitchLabel: "Active",
    hubRoutineCatchUpSwitchLabel: "Catch up missed",
    hubRoutineEnabledLabel: "Enabled",
    hubRoutineHandoffsSection: "Handoffs",
    hubRoutineHandoffEmpty: "No handoffs",
    hubRoutineHandoffToLabel: "Handoff to",
    hubRoutineHandoffInstructionPlaceholder: "Handoff instruction",
    hubRoutineHandoffAddBtn: "Add Handoff",
    hubRoutineHandoffFailed: "Handoff failed",
    hubRoutineSaveFailed: "Routine save failed",
    hubRoutineValidationName: "Name is required",
    hubRoutineValidationAgent: "Agent is required",
    hubRoutineValidationPrompt: "Prompt is required",
    hubRoutineValidationInterval: "Interval must be 1-43200 minutes",
    hubRoutineValidationCron: "Cron is required",
    hubAutomationInlinePinSub: "Enter Host Admin PIN",
    hubPinRangePlaceholder: "Admin PIN (4-32 chars)",
    hubWorkflowModalNewTitle: "New Workflow",
    hubWorkflowModalEditTitle: "Edit Workflow",
    hubWorkflowNameLabel: "Workflow Name",
    hubWorkflowNamePlaceholder: "Enter workflow name",
    hubWorkflowDescLabel: "Description",
    hubWorkflowDescPlaceholder: "Enter workflow description",
    hubWorkflowWebhookSlugLabel: "Webhook Slug",
    hubWorkflowWebhookSlugPlaceholder: "e.g. deploy-hook",
    hubWorkflowAddStepBtn: "Add Step",
    hubWorkflowStepMoveUp: "Up",
    hubWorkflowStepMoveDown: "Down",
    hubWorkflowStepNamePlaceholder: "Step name",
    hubWorkflowStepPromptPlaceholder: "Step prompt",
    hubWorkflowValidationName: "Workflow name is required",
    hubWorkflowValidationSlug: "Invalid webhook slug",
    hubWorkflowValidationSteps: "Complete all workflow steps",
    hubWorkflowSaveFailed: "Workflow save failed",
  },
  t: (key: string, params?: Record<string, string | number>) => {
    if (key === "hubAutomationPinUnset") return `PIN unset on ${params?.host ?? "host"}`;
    if (key === "hubAutomationInlinePinTitle") return `Admin PIN for ${params?.host ?? "host"}`;
    if (key === "hubWorkflowStepsLabel") return `Steps (${params?.count ?? 0})`;
    if (key === "hubWorkflowStepTitle") return `Step ${params?.index ?? 1}`;
    return key;
  },
};

mock.module("../src/i18n", () => ({
  useI18n: () => mockI18nApi,
}));

class MockBridgeHttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "BridgeHttpError";
    this.status = status;
    this.code = code;
  }
}

mock.module("../src/client", () => ({
  BridgeHttpError: MockBridgeHttpError,
}));

let currentHostCtx = {
  sessionAdminPin: "",
  setSessionAdminPin: noop as (pin: string) => void,
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostCtx,
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findButton(labelIncludes: string): RecordedPressable {
  const found = recorded.pressables.find(
    (p) => p.label.includes(labelIncludes) || p.accessibilityLabel.includes(labelIncludes),
  );
  if (!found) {
    throw new Error(
      `Button "${labelIncludes}" not found. Available: ${recorded.pressables
        .map((p) => `${p.label}|${p.accessibilityLabel}`)
        .join(", ")}`,
    );
  }
  return found;
}

function findInput(placeholderIncludes: string): RecordedInput {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholderIncludes));
  if (!found) {
    throw new Error(
      `Input "${placeholderIncludes}" not found. Available: ${recorded.inputs.map((i) => i.placeholder).join(", ")}`,
    );
  }
  return found;
}

const AGENTS_A: Agent[] = [
  { id: "agent-a1", name: "Alpha" } as Agent,
  { id: "agent-a2", name: "Beta" } as Agent,
];

const AGENTS_B: Agent[] = [
  { id: "agent-b1", name: "Gamma" } as Agent,
  { id: "agent-b2", name: "Delta" } as Agent,
];

function makeRoutine(overrides: Partial<RoutineItem> = {}): RoutineItem {
  return {
    id: "rt-1",
    agentId: "agent-a1",
    name: "Daily Digest",
    prompt: "Summarize updates",
    intervalMinutes: 60,
    cronExpression: null,
    enabled: false,
    catchUpMissed: true,
    ...overrides,
  } as RoutineItem;
}

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: "wf-1",
    name: "Deploy Pipeline",
    description: "Build and notify",
    webhookSlug: "deploy",
    steps: [{ id: "s1", name: "Build", agentId: "agent-a1", promptTemplate: "{{input}}" }],
    nodes: [{ id: "s1", kind: "agent", title: "Build", agentId: "agent-a1", promptTemplate: "{{input}}" }],
    edges: [],
    ...overrides,
  } as Workflow;
}

function makeImpactPreview(routineName: string) {
  return {
    routineName,
    agentName: "Alpha",
    agentPermissionMode: "default",
    scheduleSummary: "Every 60m",
    impactLevel: "medium",
    requiredHost: "vps",
    inferredToolNeeds: ["web_search"],
    downstreamHandoffs: [],
    nonInteractiveWarnings: [],
  };
}

function makePinError(code: "ADMIN_PIN_REQUIRED" | "ADMIN_PIN_NOT_CONFIGURED", msg: string) {
  return new MockBridgeHttpError(403, msg, code);
}

function makeMockClient(overrides: Record<string, unknown> = {}) {
  return {
    getAdminPinStatus: async () => ({ configured: true }),
    previewRoutineImpactDraft: async (input: { name: string }) => makeImpactPreview(input.name),
    createRoutine: async (input: Record<string, unknown>) =>
      makeRoutine({ id: "rt-created", name: String(input.name ?? "Created") }),
    updateRoutine: async (id: string, input: Record<string, unknown>) =>
      makeRoutine({ id, name: String(input.name ?? "Updated") }),
    createRoutineFlowLink: async () => ({ id: "link-1" }),
    deleteRoutineFlowLink: async () => {},
    createWorkflow: async (input: Record<string, unknown>) =>
      makeWorkflow({ id: "wf-created", name: String(input.name ?? "Created") }),
    updateWorkflow: async (id: string, input: Record<string, unknown>) =>
      makeWorkflow({ id, name: String(input.name ?? "Updated") }),
    ...overrides,
  } as unknown as Parameters<
    typeof import("../src/components/agents/RoutineEditorModal").RoutineEditorModal
  >[0]["client"];
}

async function main() {
  const { RoutineEditorModal } = await import("../src/components/agents/RoutineEditorModal");
  const { WorkflowEditorModal } = await import("../src/components/agents/WorkflowEditorModal");

  // ---------------------------------------------------------------------------
  // RoutineEditorModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "routine-host-switch-resets-drafts-and-stale-pin-status") {
    const pinStatusA = deferred<{ configured: boolean }>();
    const clientA = makeMockClient({
      getAdminPinStatus: () => pinStatusA.promise,
      createRoutine: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Host A Admin PIN required");
      },
    });
    const clientB = makeMockClient({
      getAdminPinStatus: async () => ({ configured: true }),
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    // Fill draft, add a pending handoff, and trigger 403 PIN prompt on Host A.
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Host A Routine");
      findInput("Enter routine prompt").onChangeText?.("Secret prompt A");
      findInput("Handoff instruction").onChangeText?.("Forward A");
    });
    await act(async () => {
      findButton("Add Handoff").onPress?.();
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Switch to Host B while Host A's getAdminPinStatus is still pending!
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    const nameOnHostB = findInput("Enter routine name").value;
    const promptOnHostB = findInput("Enter routine prompt").value;
    const pendingHandoffVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Forward A"));
    const pinPromptVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Admin PIN for Host"));

    // Resolve Host A's slow getAdminPinStatus as { configured: false } -> must NOT poison Host B!
    await act(async () => {
      pinStatusA.resolve({ configured: false });
      await Promise.resolve();
    });
    await flush();

    // Trigger a 403 PIN prompt on Host B -> Save must remain enabled (configured: true on Host B)!
    const clientB403 = makeMockClient({
      getAdminPinStatus: async () => ({ configured: true }),
      createRoutine: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Enter PIN for B");
      },
    });
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB403}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Host B Routine");
      findInput("Enter routine prompt").onChangeText?.("Prompt B");
    });
    // Also test stale pinStatusA resolving RIGHT AFTER Host B triggers needsPinPrompt!
    const pinStatusSlow = deferred<{ configured: boolean }>();
    const clientA2 = makeMockClient({ getAdminPinStatus: () => pinStatusSlow.promise });
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA2}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB403}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Host B Routine");
      findInput("Enter routine prompt").onChangeText?.("Prompt B");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();
    await act(async () => {
      pinStatusSlow.resolve({ configured: false });
      await Promise.resolve();
    });
    await flush();
    const saveDisabledAfterStalePinStatus = Boolean(findButton("Save with PIN").disabled);

    console.log(
      JSON.stringify({
        nameOnHostB,
        promptOnHostB,
        pendingHandoffVisibleOnHostB,
        pinPromptVisibleOnHostB,
        saveDisabledAfterStalePinStatus,
      }),
    );
    return;
  }

  if (scenario === "routine-double-tap-save-and-preview") {
    let createRoutineCalls = 0;
    let previewCalls = 0;
    const createD = deferred<RoutineItem>();
    const previewD = deferred<ReturnType<typeof makeImpactPreview>>();

    const clientA = makeMockClient({
      createRoutine: () => {
        createRoutineCalls += 1;
        return createD.promise;
      },
      previewRoutineImpactDraft: () => {
        previewCalls += 1;
        return previewD.promise;
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    // Part A: Disabled routine -> rapid double tap Save -> createRoutine called once.
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Job 1");
      findInput("Enter routine prompt").onChangeText?.("Run 1");
    });
    const saveBtn1 = findButton("Save");
    act(() => {
      saveBtn1.onPress?.();
      saveBtn1.onPress?.();
    });
    await flush();
    await act(async () => {
      createD.resolve(makeRoutine());
      await Promise.resolve();
    });
    await flush();

    // Part B: Enabled routine -> rapid double tap Save -> previewRoutineImpactDraft called once.
    await act(async () => {
      recorded.switches[0]?.onValueChange?.(true);
    });
    await flush();
    const saveBtn2 = findButton("Save");
    act(() => {
      saveBtn2.onPress?.();
      saveBtn2.onPress?.();
    });
    await flush();
    await act(async () => {
      previewD.resolve(makeImpactPreview("Job 1"));
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ createRoutineCalls, previewCalls }));
    return;
  }

  if (scenario === "routine-stale-save-across-host-switch-and-close") {
    let staleOnSavedCalls = 0;
    let staleOnLinksChangedCalls = 0;
    let staleOnCloseCalls = 0;
    let staleSetSessionPinCalls = 0;

    const createSuccessD = deferred<RoutineItem>();
    const create403D = deferred<RoutineItem>();
    let callNum = 0;

    currentHostCtx = {
      sessionAdminPin: "123456",
      setSessionAdminPin: () => {
        staleSetSessionPinCalls += 1;
      },
    };

    const clientA = makeMockClient({
      createRoutine: () => {
        callNum += 1;
        return callNum === 1 ? createSuccessD.promise : create403D.promise;
      },
    });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={() => {
            staleOnCloseCalls += 1;
          }}
          onSaved={() => {
            staleOnSavedCalls += 1;
          }}
          onLinksChanged={() => {
            staleOnLinksChangedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    // Add a pending handoff + start save on Host A.
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Host A Job");
      findInput("Enter routine prompt").onChangeText?.("Prompt A");
      findButton("Add Handoff").onPress?.();
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Switch to Host B before Host A's createRoutine resolves!
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={() => {
            staleOnCloseCalls += 1;
          }}
          onSaved={() => {
            staleOnSavedCalls += 1;
          }}
          onLinksChanged={() => {
            staleOnLinksChangedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      createSuccessD.resolve(makeRoutine({ id: "rt-host-a", name: "Host A Job" }));
      await Promise.resolve();
    });
    await flush();

    // Part 2: Start save #2 on Host A, switch to Host B, then reject Host A with 403!
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Host A Fail");
      findInput("Enter routine prompt").onChangeText?.("Prompt A Fail");
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      create403D.reject(makePinError("ADMIN_PIN_REQUIRED", "Host A PIN rejected"));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        staleOnSavedCalls,
        staleOnLinksChangedCalls,
        staleOnCloseCalls,
        staleSetSessionPinCalls,
        hostBHasPinPromptFromStale403: recorded.texts.some((txt) => txt.includes("Admin PIN for Host B")),
        hostBHasErrorFromStale403: recorded.texts.some((txt) => txt.includes("Host A PIN rejected")),
      }),
    );
    return;
  }

  if (scenario === "routine-stale-impact-preview-and-confirm-aborted") {
    const preview1 = deferred<ReturnType<typeof makeImpactPreview>>();
    let createCallsFromStaleConfirm = 0;

    const clientA = makeMockClient({
      previewRoutineImpactDraft: () => preview1.promise,
      createRoutine: async () => {
        createCallsFromStaleConfirm += 1;
        return makeRoutine();
      },
    });
    const clientB = makeMockClient({
      createRoutine: async () => {
        createCallsFromStaleConfirm += 1;
        return makeRoutine();
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Active A");
      findInput("Enter routine prompt").onChangeText?.("Prompt A");
      recorded.switches[0]?.onValueChange?.(true);
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Switch to Host B before preview resolves!
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      preview1.resolve(makeImpactPreview("Active A"));
      await Promise.resolve();
    });
    await flush();
    const confirmShownAfterHostSwitch = confirmDialogs.length > 0;
    confirmDialogs.length = 0;

    // Part B: Preview resolves while on Host A (shows confirm dialog), THEN switch to Host B, THEN user taps stale Confirm!
    const clientAImmediate = makeMockClient({
      previewRoutineImpactDraft: async () => makeImpactPreview("Active A2"),
      createRoutine: async () => {
        createCallsFromStaleConfirm += 1;
        return makeRoutine();
      },
    });
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientAImmediate}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Active A2");
      findInput("Enter routine prompt").onChangeText?.("Prompt A2");
      recorded.switches[0]?.onValueChange?.(true);
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    const staleConfirm = confirmDialogs.pop();

    // Switch to Host B before stale confirm callback executes!
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={null}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      staleConfirm?.onConfirm();
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ confirmShownAfterHostSwitch, createCallsFromStaleConfirm }));
    return;
  }

  if (scenario === "routine-handoff-403-cannot-bypass-impact-preview") {
    let previewCalls = 0;
    let updateCallsBeforeConfirm = 0;
    const existing = makeRoutine({ id: "rt-edit-1", enabled: false });

    const clientA = makeMockClient({
      createRoutineFlowLink: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Admin PIN needed for handoff");
      },
      previewRoutineImpactDraft: async () => {
        previewCalls += 1;
        return makeImpactPreview(existing.name);
      },
      updateRoutine: async () => {
        updateCallsBeforeConfirm += 1;
        return existing;
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={existing}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    // Trigger 403 via Add Handoff -> sets needsPinPrompt = true!
    await act(async () => {
      findButton("Add Handoff").onPress?.();
    });
    await flush();

    // Now enable the routine and tap "Save with PIN" -> MUST STILL preview impact instead of bypassing!
    await act(async () => {
      recorded.switches[0]?.onValueChange?.(true);
    });
    await act(async () => {
      findButton("Save with PIN").onPress?.();
    });
    await flush();

    console.log(JSON.stringify({ previewCalls, updateCallsBeforeConfirm }));
    return;
  }

  if (scenario === "routine-double-tap-handoff-add-and-delete") {
    let createLinkCalls = 0;
    let deleteLinkCalls = 0;
    const addD = deferred<{ id: string }>();
    const delD = deferred<void>();
    const existing = makeRoutine({ id: "rt-links-1" });
    const existingLinks: RoutineFlowLink[] = [
      {
        id: "link-1",
        routineId: "rt-links-1",
        fromAgentId: "agent-a1",
        toAgentId: "agent-a2",
        instruction: "Review output",
      } as RoutineFlowLink,
    ];

    const clientA = makeMockClient({
      createRoutineFlowLink: () => {
        createLinkCalls += 1;
        return addD.promise;
      },
      deleteRoutineFlowLink: () => {
        deleteLinkCalls += 1;
        return delD.promise;
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={existing}
          agents={AGENTS_A}
          existingLinks={existingLinks}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    const addBtn = findButton("Add Handoff");
    act(() => {
      addBtn.onPress?.();
      addBtn.onPress?.();
    });
    await flush();
    await act(async () => {
      addD.resolve({ id: "link-2" });
      await Promise.resolve();
    });
    await flush();

    const delBtn = findButton("Remove handoff to");
    act(() => {
      delBtn.onPress?.();
      delBtn.onPress?.();
    });
    await flush();
    await act(async () => {
      delD.resolve();
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ createLinkCalls, deleteLinkCalls }));
    return;
  }

  if (scenario === "routine-stale-handoff-across-host-switch") {
    let hostBOnLinksChangedCalls = 0;
    const link1 = deferred<{ id: string }>();
    const link2 = deferred<{ id: string }>();
    let linkCall = 0;
    const existingA = makeRoutine({ id: "rt-shared" });
    const existingB = makeRoutine({ id: "rt-shared", agentId: "agent-b1" });

    const clientA = makeMockClient({
      createRoutineFlowLink: () => {
        linkCall += 1;
        return linkCall === 1 ? link1.promise : link2.promise;
      },
    });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={existingA}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={() => {
            hostBOnLinksChangedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Handoff instruction").onChangeText?.("Host A instruction");
    });
    act(() => {
      findButton("Add Handoff").onPress?.();
    });
    await flush();

    // Switch to Host B (even with matching routine.id "rt-shared"!) and type Host B's handoff draft.
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={existingB}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={() => {
            hostBOnLinksChangedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Handoff instruction").onChangeText?.("Host B instruction");
    });

    await act(async () => {
      link1.resolve({ id: "link-a" });
      await Promise.resolve();
    });
    await flush();
    const hostBHandoffDraftAfterStaleSuccess = findInput("Handoff instruction").value;

    // Part 2: Reject stale handoff on Host A with 403 after switching to Host B.
    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={existingA}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();
    act(() => {
      findButton("Add Handoff").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientB}
          routine={existingB}
          agents={AGENTS_B}
          existingLinks={[]}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      link2.reject(makePinError("ADMIN_PIN_REQUIRED", "Host A handoff PIN error"));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        hostBOnLinksChangedCalls,
        hostBHandoffDraftAfterStaleSuccess,
        hostBHasPinPromptAfterStale403: recorded.texts.some((txt) => txt.includes("Admin PIN for Host B")),
        hostBHasErrorAfterStale403: recorded.texts.some((txt) => txt.includes("Host A handoff PIN error")),
      }),
    );
    return;
  }

  if (scenario === "routine-invalid-interval-rejected") {
    let createCalls = 0;
    const clientA = makeMockClient({
      createRoutine: async () => {
        createCalls += 1;
        return makeRoutine();
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
          onLinksChanged={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Bad Interval");
      findInput("Enter routine prompt").onChangeText?.("Run");
      findInput("60").onChangeText?.("60abc");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();
    const alphaErrorVisible = recorded.texts.some((txt) => txt.includes("Interval must be 1-43200"));

    await act(async () => {
      findInput("60").onChangeText?.("15.5");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();
    const floatErrorVisible = recorded.texts.some((txt) => txt.includes("Interval must be 1-43200"));

    console.log(JSON.stringify({ createCalls, alphaErrorVisible, floatErrorVisible }));
    return;
  }

  if (scenario === "routine-active-happy-path") {
    let previewCalls = 0;
    let createdName = "";
    let onSavedCalls = 0;
    let onLinksChangedCalls = 0;
    let onCloseCalls = 0;

    const clientA = makeMockClient({
      previewRoutineImpactDraft: async (input: { name: string }) => {
        previewCalls += 1;
        return makeImpactPreview(input.name);
      },
      createRoutine: async (input: { name: string }) => {
        createdName = input.name;
        return makeRoutine({ id: "rt-happy", name: input.name, enabled: true });
      },
    });

    await act(async () => {
      root.render(
        <RoutineEditorModal
          visible
          client={clientA}
          routine={null}
          agents={AGENTS_A}
          existingLinks={[]}
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
          onLinksChanged={() => {
            onLinksChangedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter routine name").onChangeText?.("Morning Brief");
      findInput("Enter routine prompt").onChangeText?.("Summarize tasks");
      findInput("Handoff instruction").onChangeText?.("Notify team");
      recorded.switches[0]?.onValueChange?.(true);
    });
    await act(async () => {
      findButton("Add Handoff").onPress?.();
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    const dialog = confirmDialogs.pop();
    await act(async () => {
      dialog?.onConfirm();
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        previewCalls,
        createdName,
        onSavedCalls,
        onLinksChangedCalls,
        onCloseCalls,
      }),
    );
    return;
  }

  // ---------------------------------------------------------------------------
  // WorkflowEditorModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "workflow-host-switch-resets-drafts-and-stale-pin-status") {
    const pinStatusA = deferred<{ configured: boolean }>();
    const clientA = makeMockClient({
      getAdminPinStatus: () => pinStatusA.promise,
      createWorkflow: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Host A Workflow PIN required");
      },
    });
    const clientB = makeMockClient({
      getAdminPinStatus: async () => ({ configured: true }),
      createWorkflow: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Host B Workflow PIN required");
      },
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Host A Flow");
      findInput("e.g. deploy-hook").onChangeText?.("host-a-hook");
      findInput("Step name").onChangeText?.("Step A");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Switch to Host B while Host A's getAdminPinStatus is pending.
    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientB}
          workflow={null}
          agents={AGENTS_B}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    const nameOnHostB = findInput("Enter workflow name").value;
    const slugOnHostB = findInput("e.g. deploy-hook").value;
    const pinPromptVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Admin PIN for Host"));

    // Trigger needsPinPrompt on Host B, THEN resolve Host A's stale pin status as configured: false!
    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Host B Flow");
      findInput("Step name").onChangeText?.("Step B");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    await act(async () => {
      pinStatusA.resolve({ configured: false });
      await Promise.resolve();
    });
    await flush();

    const saveDisabledAfterStalePinStatus = Boolean(findButton("Save with PIN").disabled);

    console.log(
      JSON.stringify({
        nameOnHostB,
        slugOnHostB,
        pinPromptVisibleOnHostB,
        saveDisabledAfterStalePinStatus,
      }),
    );
    return;
  }

  if (scenario === "workflow-double-tap-save") {
    let createWorkflowCalls = 0;
    const createD = deferred<Workflow>();
    const clientA = makeMockClient({
      createWorkflow: () => {
        createWorkflowCalls += 1;
        return createD.promise;
      },
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Flow 1");
      findInput("Step name").onChangeText?.("Step 1");
    });

    const saveBtn = findButton("Save");
    act(() => {
      saveBtn.onPress?.();
      saveBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      createD.resolve(makeWorkflow());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ createWorkflowCalls }));
    return;
  }

  if (scenario === "workflow-stale-save-across-host-switch") {
    let onSavedCalls = 0;
    let onCloseCalls = 0;
    let setSessionPinCalls = 0;
    const createD = deferred<Workflow>();

    currentHostCtx = {
      sessionAdminPin: "123456",
      setSessionAdminPin: () => {
        setSessionPinCalls += 1;
      },
    };

    const clientA = makeMockClient({
      createWorkflow: () => createD.promise,
    });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Host A Flow");
      findInput("Step name").onChangeText?.("Step 1");
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Switch to Host B before createWorkflow resolves.
    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientB}
          workflow={null}
          agents={AGENTS_B}
          hostShortLabel="Host B"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      createD.resolve(makeWorkflow({ id: "wf-a" }));
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onSavedCalls, onCloseCalls, setSessionPinCalls }));
    return;
  }

  if (scenario === "workflow-stale-403-error-across-host-switch") {
    const updateD = deferred<Workflow>();
    const wf = makeWorkflow({ id: "wf-shared" });
    const clientA = makeMockClient({
      updateWorkflow: () => updateD.promise,
    });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={wf}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientB}
          workflow={wf}
          agents={AGENTS_B}
          hostShortLabel="Host B"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      updateD.reject(makePinError("ADMIN_PIN_NOT_CONFIGURED", "Host A Admin PIN not configured"));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        hostBHasPinPrompt: recorded.texts.some((txt) => txt.includes("Admin PIN for Host B")),
        hostBHasError: recorded.texts.some((txt) => txt.includes("PIN unset")),
        hostBSaveDisabled: Boolean(findButton("Save").disabled),
      }),
    );
    return;
  }

  if (scenario === "workflow-close-aborts-inflight-save") {
    let onSavedCalls = 0;
    let onCloseCalls = 0;
    const createD = deferred<Workflow>();
    const clientA = makeMockClient({
      createWorkflow: () => createD.promise,
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Closing Flow");
      findInput("Step name").onChangeText?.("Step 1");
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible={false}
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      createD.resolve(makeWorkflow());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onSavedCalls, onCloseCalls }));
    return;
  }

  if (scenario === "workflow-unmount-aborts-inflight-save") {
    let onSavedCalls = 0;
    let onCloseCalls = 0;
    const createD = deferred<Workflow>();
    const clientA = makeMockClient({
      createWorkflow: () => createD.promise,
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onSaved={() => {
            onSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Unmount Flow");
      findInput("Step name").onChangeText?.("Step 1");
    });
    act(() => {
      findButton("Save").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(null);
    });
    await flush();

    await act(async () => {
      createD.resolve(makeWorkflow());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onSavedCalls, onCloseCalls }));
    return;
  }

  if (scenario === "workflow-active-happy-path") {
    let createdStepCount = 0;
    let createOnSavedCalls = 0;
    let createOnCloseCalls = 0;
    let complexPatch: Record<string, unknown> = {};

    const clientA = makeMockClient({
      createWorkflow: async (input: { steps?: unknown[] }) => {
        createdStepCount = input.steps?.length ?? 0;
        return makeWorkflow({ id: "wf-new" });
      },
      updateWorkflow: async (_id: string, patch: Record<string, unknown>) => {
        complexPatch = patch;
        return makeWorkflow({ id: "wf-complex", name: String(patch.name ?? "") });
      },
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={null}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={() => {
            createOnCloseCalls += 1;
          }}
          onSaved={() => {
            createOnSavedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Two Step Flow");
      findButton("Add Step").onPress?.();
    });
    await flush();
    await act(async () => {
      const stepNameInputs = recorded.inputs.filter((i) => i.placeholder.includes("Step name"));
      stepNameInputs[0]?.onChangeText?.("Research");
      stepNameInputs[1]?.onChangeText?.("Draft");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    // Now edit a complex branching workflow -> should preserve graph (no `steps` in patch).
    const complexWf = makeWorkflow({
      id: "wf-complex",
      name: "Branching Flow",
      nodes: [
        { id: "n1", kind: "condition", title: "Check", conditionExpr: "ok" } as Workflow["nodes"][number],
      ],
      edges: [],
    });

    await act(async () => {
      root.render(
        <WorkflowEditorModal
          visible
          client={clientA}
          workflow={complexWf}
          agents={AGENTS_A}
          hostShortLabel="Host A"
          onClose={noop}
          onSaved={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter workflow name").onChangeText?.("Renamed Complex Flow");
    });
    await act(async () => {
      findButton("Save").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        createdStepCount,
        createOnSavedCalls,
        createOnCloseCalls,
        complexPatchHasSteps: "steps" in complexPatch,
        complexPatchName: complexPatch.name,
      }),
    );
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
