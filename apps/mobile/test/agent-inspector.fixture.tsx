// Isolate React Native mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

// Lightweight custom React DOM host container via standard HTML elements so we can inspect rendered tree & invoke handlers directly.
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
  inputs: Array<{
    placeholder: string;
    value: string;
    editable?: boolean;
    onChangeText?: (v: string) => void;
  }>;
  texts: string[];
} = { pressables: [], inputs: [], texts: [] };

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

mock.module("react-native", () => ({
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  ActivityIndicator: () => null,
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
    const label = flattenText(children);
    recorded.pressables.push({ label, disabled, onPress });
    return children ?? null;
  },
  TextInput: ({
    placeholder,
    value,
    editable,
    onChangeText,
  }: {
    placeholder?: string;
    value?: string;
    editable?: boolean;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({ placeholder: placeholder ?? "", value: value ?? "", editable, onChangeText });
    return null;
  },
}));

mock.module("../src/context/HostContext", () => ({
  useHost: () => ({ sessionAdminPin: "123456" }),
}));

mock.module("../src/i18n", () => ({
  useI18n: () => ({ language: "en", strings: {}, t: (s: string) => s }),
}));

mock.module("../src/theme", () => ({
  useHorizonPalette: () => ({
    text: "#fff",
    textSecondary: "#ccc",
    textMuted: "#888",
    surface: "#111",
    card: "#222",
    border: "#333",
    accent: "#09f",
    dockActiveFg: "#000",
    danger: "#f00",
  }),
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
    resetRecorded();
    return visible ? [header, children] : null;
  },
}));

const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();

const createdMemories: Array<{ host: string; agentId: string; content: string }> = [];
const installedSkills: Array<{ host: string; agentId: string; url: string }> = [];
const deletedMemories: Array<{ host: string; id: string }> = [];
const deletedSkills: Array<{ host: string; path: string }> = [];

function makeAgent(id: string) {
  return {
    id,
    name: `Agent ${id}`,
    role: "Assistant",
    permissionMode: "ask",
    allowAutomation: true,
    computerUse: false,
    workspacePath: `/ws/${id}`,
    allowedFolders: [],
    providerId: "openai",
    model: "gpt-5",
    reasoningEffort: "medium",
    backupModels: [],
  } as never;
}

function makeClient(host: string) {
  const memStore: Record<string, Array<{ id: string; content: string; scope: string; tags: string[] }>> = {
    A: [{ id: "mem-A-1", content: `Memory ${host}-A`, scope: "private", tags: [] }],
    B: [{ id: "mem-B-1", content: `Memory ${host}-B`, scope: "private", tags: [] }],
  };
  const skillStore: Record<
    string,
    Array<{ name: string; path: string; scope: string; description: string }>
  > = {
    A: [
      { name: "SkillOne", path: "/skills/one.md", scope: "agent", description: "One" },
      { name: "SkillTwo", path: "/skills/two.md", scope: "agent", description: "Two" },
      { name: "SharedSkill", path: "/skills/shared.md", scope: "global", description: "Shared" },
    ],
    B: [
      { name: "SkillB", path: "/skills/b.md", scope: "agent", description: "B" },
      { name: "SharedSkill", path: "/skills/shared.md", scope: "global", description: "Shared" },
    ],
  };

  return {
    listMemories: async (agentId: string) => {
      if (
        (scenario === "load-agent-switch" && agentId === "A") ||
        (scenario === "load-host-switch" && host === "A")
      ) {
        await pendingA.promise;
      }
      if (scenario === "state-reset-on-switch" && agentId === "B") {
        await pendingB.promise;
      }
      return [...(memStore[agentId] ?? [])];
    },
    listSkillOverlapPairs: async () => [],
    previewSkillMerge: async () => ({
      keepPath: "",
      archivePath: "",
      keepName: "",
      archiveName: "",
      overlapPercent: 0,
      keepPinned: false,
      archivePinned: false,
      archiveUsedByRoutine: false,
      canArchive: false,
      blockReason: null,
      diffLines: [],
    }),
    confirmSkillMerge: async () => ({
      keepPath: "",
      archivePath: "",
      keepName: "",
      archiveName: "",
      overlapPercent: 0,
      keepPinned: false,
      archivePinned: false,
      archiveUsedByRoutine: false,
      canArchive: false,
      blockReason: null,
      diffLines: [],
    }),
    listSkills: async (agentId: string) => {
      if (
        (scenario === "load-agent-switch" && agentId === "A") ||
        (scenario === "load-host-switch" && host === "A")
      ) {
        await pendingA.promise;
      }
      if (scenario === "state-reset-on-switch" && agentId === "B") {
        await pendingB.promise;
      }
      return [...(skillStore[agentId] ?? [])];
    },
    createMemory: async (input: { agentId: string; content: string }) => {
      createdMemories.push({ host, agentId: input.agentId, content: input.content });
      if (
        (scenario === "add-memory-agent-switch" || scenario === "add-memory-double-tap") &&
        input.agentId === "A"
      ) {
        await pendingA.promise;
      }
      const next = {
        id: `mem-new-${createdMemories.length}`,
        content: input.content,
        scope: "private",
        tags: ["mobile"],
      };
      memStore[input.agentId] = [next, ...(memStore[input.agentId] ?? [])];
      return next;
    },
    previewMemoryCorrectionImpact: async (input: { agentId: string; newContent: string }) => ({
      revision: `rev-${host}-${input.agentId}`,
      hasImpact: false,
      targetScope: "private",
      affectedMemories: [],
      readerAgentIds: [],
      potentiallyAffectedRoutines: [],
      retainedAgentIds: [],
      retainedChannelIds: [],
      removedAgentIds: [],
      removedChannelIds: [],
    }),
    applyMemoryCorrectionWithScope: async (input: { agentId: string; newContent: string }) => {
      if (
        (scenario === "apply-correction-error-switch" || scenario === "apply-correction-overlap") &&
        input.agentId === "A"
      ) {
        await pendingA.promise;
        if (scenario === "apply-correction-error-switch") {
          throw new Error("Apply failed on A");
        }
      }
      if (scenario === "apply-correction-overlap" && input.agentId === "B") {
        await pendingB.promise;
      }
      memStore[input.agentId] = [
        { id: `corr-${input.agentId}`, content: input.newContent, scope: "private", tags: ["corrected"] },
        ...(memStore[input.agentId] ?? []),
      ];
      return { applied: true };
    },
    deleteMemory: async (id: string) => {
      deletedMemories.push({ host, id });
      if (scenario === "delete-memory-error-switch" && id === "mem-A-1") {
        await pendingA.promise;
        throw new Error("Delete memory failed on A");
      }
      for (const k of Object.keys(memStore)) {
        memStore[k] = (memStore[k] ?? []).filter((m) => m.id !== id);
      }
      return true;
    },
    getSkillStudioDetail: async (path: string) => {
      if (
        (scenario === "skill-detail-out-of-order" || scenario === "skill-detail-collapse") &&
        path === "/skills/one.md"
      ) {
        await pendingA.promise;
      }
      return {
        path,
        content: `DETAIL:${path}`,
        securityPassed: true,
        readOnly: false,
      };
    },
    deleteSkill: async (path: string) => {
      deletedSkills.push({ host, path });
      if (scenario === "delete-skill-host-switch" && host === "A") {
        await pendingA.promise;
      }
      for (const k of Object.keys(skillStore)) {
        skillStore[k] = (skillStore[k] ?? []).filter((s) => s.path !== path);
      }
      return true;
    },
    installSkillFromUrl: async (url: string, agentId: string) => {
      installedSkills.push({ host, agentId, url });
      if (
        (scenario === "install-skill-agent-switch" || scenario === "install-skill-double-tap") &&
        agentId === "A"
      ) {
        await pendingA.promise;
      }
      skillStore[agentId] = [
        { name: `Installed:${url}`, path: `/skills/${url}.md`, scope: "agent", description: "Installed" },
        ...(skillStore[agentId] ?? []),
      ];
      return { ok: true };
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");
const agentA = makeAgent("A");
const agentB = makeAgent("B");

const { AgentInspectorModal } = await import("../src/components/chat/AgentInspectorModal");

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
}

async function renderModal(
  visible: boolean,
  agent: ReturnType<typeof makeAgent> | null,
  client: ReturnType<typeof makeClient> | null,
) {
  await act(async () => {
    root.render(
      <AgentInspectorModal visible={visible} agent={agent} client={client as never} onClose={noop} />,
    );
  });
}

function findPressable(match: string | RegExp) {
  return [...recorded.pressables]
    .reverse()
    .find((p) => (typeof match === "string" ? p.label.includes(match) : match.test(p.label)));
}

function findInput(match: string) {
  return [...recorded.inputs].reverse().find((i) => i.placeholder.includes(match));
}

async function click(match: string | RegExp) {
  const btn = findPressable(match);
  if (!btn?.onPress)
    throw new Error(
      `Button not found: ${String(match)}; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
    );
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
  memoryInput: findInput("Add or correct")?.value ?? null,
  skillInput: findInput("owner/repo")?.value ?? null,
  memoryInputEditable: findInput("Add or correct")?.editable ?? null,
});

const result: Record<string, unknown> = {};

if (scenario === "load-agent-switch") {
  await renderModal(true, agentA, clientA);
  await renderModal(true, agentB, clientA);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "load-host-switch") {
  await renderModal(true, agentA, clientA);
  await renderModal(true, agentA, clientB);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "state-reset-on-switch") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await typeInto("owner/repo", "draft-skill-A");
  await click("SkillOne");
  result.onA = snapshot();
  await renderModal(true, agentB, clientA);
  result.onBPending = snapshot();
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "skill-detail-out-of-order") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await click("SkillOne");
  await click("SkillTwo");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "skill-detail-collapse") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await click("SkillOne");
  await click("SkillOne");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "add-memory-agent-switch") {
  await renderModal(true, agentA, clientA);
  await typeInto("Add or correct", "new-mem-A");
  await click("Save");
  await renderModal(true, agentB, clientA);
  await typeInto("Add or correct", "draft-B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "add-memory-double-tap") {
  await renderModal(true, agentA, clientA);
  await typeInto("Add or correct", "dup-mem");
  const btn = findPressable("Save");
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
} else if (scenario === "apply-correction-error-switch") {
  await renderModal(true, agentA, clientA);
  await typeInto("Add or correct", "corr-A");
  await click("Impact");
  await click("Apply reviewed correction");
  await renderModal(true, agentB, clientA);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "apply-correction-overlap") {
  await renderModal(true, agentA, clientA);
  await typeInto("Add or correct", "corr-A");
  await click("Impact");
  await click("Apply reviewed correction");
  await renderModal(true, agentB, clientA);
  await typeInto("Add or correct", "corr-B");
  await click("Impact");
  await click("Apply reviewed correction");
  result.beforeResolveA = snapshot();
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.afterResolveA = snapshot();
  await act(async () => {
    pendingB.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.afterResolveB = snapshot();
} else if (scenario === "install-skill-agent-switch") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await typeInto("owner/repo", "org/repo-a");
  await click("Install");
  await renderModal(true, agentB, clientA);
  await typeInto("owner/repo", "org/repo-b");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "install-skill-double-tap") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await typeInto("owner/repo", "org/repo-dup");
  const btn = findPressable("Install");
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
} else if (scenario === "delete-skill-host-switch") {
  await renderModal(true, agentA, clientA);
  await click("Skills (");
  await click("SharedSkill");
  await click("Delete");
  await renderModal(true, agentA, clientB);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "delete-memory-error-switch") {
  await renderModal(true, agentA, clientA);
  await click("Delete");
  await renderModal(true, agentB, clientA);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "happy-path-ok") {
  await renderModal(true, agentA, clientA);
  await typeInto("Add or correct", "fresh-mem");
  await click("Save");
  await typeInto("Add or correct", "reviewed-mem");
  await click("Impact");
  await click("Apply reviewed correction");
  await click("Skills (");
  await click("SkillOne");
  await typeInto("owner/repo", "org/new-skill");
  await click("Install");
  result.after = snapshot();
}

await act(async () => {
  root.unmount();
});

console.log(
  JSON.stringify({
    ...result,
    createdMemories,
    installedSkills,
    deletedMemories,
    deletedSkills,
  }),
);
