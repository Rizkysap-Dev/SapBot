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
  pressables: Array<{ label: string; disabled?: boolean; borderColor?: string; onPress?: () => void }>;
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
    const props = (node as { props?: { children?: ReactNode } }).props;
    return flattenText(props?.children);
  }
  return "";
}

function extractBorderColor(style: unknown): string | undefined {
  if (!style) return undefined;
  if (Array.isArray(style)) {
    for (let i = style.length - 1; i >= 0; i--) {
      const c = extractBorderColor(style[i]);
      if (c) return c;
    }
    return undefined;
  }
  if (typeof style === "object" && "borderColor" in style) {
    return String((style as { borderColor?: string }).borderColor ?? "");
  }
  return undefined;
}

mock.module("react-native", () => ({
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (
      style &&
      !Array.isArray(style) &&
      typeof style === "object" &&
      (style as Record<string, unknown>).flex === 1 &&
      (style as Record<string, unknown>).gap === 10
    ) {
      resetRecorded();
    }
    return children ?? null;
  },
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  ActivityIndicator: () => null,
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

const fakeI18n = { language: "en" as const, strings: {}, t: (en: string) => en };
mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: () => null,
}));

mock.module("../src/components/MobileMarkdown", () => ({
  MobileMarkdown: ({ content }: { content: string }) => {
    recorded.texts.push(content);
    return null;
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  MotionPressable: ({
    children,
    disabled,
    style,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    style?: unknown;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({
      label: flattenText(children),
      disabled,
      borderColor: extractBorderColor(style),
      onPress,
    });
    return children ?? null;
  },
}));

const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();
let unhandledError: string | null = null;
process.on("unhandledRejection", (reason) => {
  unhandledError = reason instanceof Error ? reason.message : String(reason);
});

const counts = {
  generateBrief: 0,
  createProject: 0,
  createIssue: 0,
  launchSwarm: 0,
  createArtifact: 0,
};

function makeClient(host: string) {
  let briefMode: "full" | "delta" = "full";
  const issuesByHost = [
    {
      id: `issue-${host}-1`,
      title: `Issue ${host}`,
      description: "",
      priority: "medium",
      status: "backlog",
      projectId: `proj-${host}-1`,
    },
  ];
  return {
    listDailyBriefs: async () => {
      if (scenario === "subtab-switch-stale-load") {
        await pendingA.promise;
        throw new Error("Brief load failed");
      }
      return {
        briefs: [
          {
            id: `brief-${host}-1`,
            dateKey: "2026-12-28",
            kind: "manual",
            title: `Brief ${host}`,
            markdown: `Markdown ${host}`,
            createdAt: "2026-12-28T00:00:00Z",
            stats: { spend24hUsd: 0, openIssues: 1 },
          },
        ],
        config: { briefMode, requireDailyProof: false },
      };
    },
    generateDailyBrief: async () => {
      counts.generateBrief += 1;
      if (scenario === "brief-generate-double-tap") {
        await pendingA.promise;
      }
      return {
        id: `brief-gen-${counts.generateBrief}`,
        dateKey: "2026-12-28",
        kind: "manual",
        title: `Generated ${host}`,
        markdown: "Fresh brief",
        createdAt: "2026-12-28T01:00:00Z",
        stats: { spend24hUsd: 0, openIssues: 0 },
      };
    },
    updateDailyBriefConfig: async (patch: { briefMode?: "full" | "delta" }) => {
      if (scenario === "brief-mode-out-of-order" && patch.briefMode === "delta") {
        await pendingA.promise;
      }
      briefMode = patch.briefMode ?? briefMode;
      return { briefMode, requireDailyProof: false };
    },
    deleteDailyBrief: async () => true,
    listProjects: async () => {
      if (scenario === "load-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "host-switch-state-reset" && host === "B") {
        await pendingB.promise;
      }
      return [{ id: `proj-${host}-1`, name: `Project ${host}` }];
    },
    listIssues: async () => {
      if (scenario === "load-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "host-switch-state-reset" && host === "B") {
        await pendingB.promise;
      }
      return [...issuesByHost];
    },
    createProject: async (input: { name: string }) => {
      counts.createProject += 1;
      if (scenario === "kanban-create-double-tap") {
        await pendingA.promise;
      }
      return { id: `proj-new-${counts.createProject}`, name: input.name };
    },
    createIssue: async (input: { title: string; projectId: string | null; priority: string }) => {
      counts.createIssue += 1;
      if (
        scenario === "kanban-create-double-tap" ||
        (scenario === "kanban-create-host-switch" && host === "A")
      ) {
        await pendingA.promise;
      }
      return {
        id: `issue-new-${host}-${counts.createIssue}`,
        title: input.title,
        description: "",
        priority: input.priority,
        status: "backlog",
        projectId: input.projectId,
      };
    },
    updateIssue: async (id: string, patch: { status?: string; title?: string }) => {
      if (scenario === "kanban-status-out-of-order" && patch.status === "in_progress") {
        await pendingA.promise;
      }
      return {
        id,
        title: patch.title ?? `Issue ${host}`,
        description: "",
        priority: "medium",
        status: patch.status ?? "backlog",
        projectId: `proj-${host}-1`,
      };
    },
    deleteIssue: async () => true,
    listSwarmSessions: async () => {
      if (scenario === "swarm-empty-clears-selected" && host === "B") {
        return [];
      }
      return [
        { id: `sw-${host}-1`, title: `Swarm ${host} 1`, goal: "Goal 1", status: "running" },
        { id: `sw-${host}-2`, title: `Swarm ${host} 2`, goal: "Goal 2", status: "completed" },
      ];
    },
    getSwarmDetail: async (id: string) => {
      if (scenario === "swarm-detail-out-of-order" && id === "sw-A-1") {
        await pendingA.promise;
      }
      return {
        id,
        title: `Detail:${id}`,
        goal: "Goal",
        status: "running",
        workers: [{ id: `w-${id}`, name: `worker-${id}`, status: "running", output: "" }],
      };
    },
    launchSwarm: async (input: { title: string; goal: string }) => {
      counts.launchSwarm += 1;
      if (scenario === "swarm-launch-double-tap") {
        await pendingA.promise;
      }
      return {
        id: `sw-new-${counts.launchSwarm}`,
        title: input.title,
        goal: input.goal,
        status: "running",
        workers: [],
      };
    },
    cancelSwarm: async () => true,
    getKnowledgeRagStatus: async () => ({ totalDocuments: 3, totalChunks: 12 }),
    reindexKnowledgeBase: async () => ({ indexedFiles: 3, totalChunksIndexed: 12 }),
    searchKnowledgeBase: async (q: string) => {
      if (scenario === "rag-search-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "rag-search-error-handled") {
        throw new Error("RAG backend unavailable");
      }
      return [{ relativePath: `docs/${host}-${q}.md`, score: 0.92, excerpt: `Excerpt ${host}` }];
    },
    listArtifacts: async (opts?: { threadId?: string }) => {
      if (scenario === "canvas-thread-switch" && opts?.threadId === "thread-A") {
        await pendingA.promise;
      }
      const tag = opts?.threadId ?? host;
      return [
        { id: `art-${tag}`, title: `Artifact ${tag}`, kind: "markdown", version: 1, content: `Body ${tag}` },
      ];
    },
    createArtifact: async (input: { title: string; content: string }) => {
      counts.createArtifact += 1;
      if (scenario === "canvas-save-double-tap") {
        await pendingA.promise;
      }
      return {
        id: `art-new-${counts.createArtifact}`,
        title: input.title,
        kind: "markdown",
        version: 1,
        content: input.content,
      };
    },
    updateArtifact: async (id: string, input: { title: string; content: string }) => ({
      id,
      title: input.title,
      kind: "markdown",
      version: 2,
      content: input.content,
    }),
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");
const palette = {
  text: "#fff",
  textMuted: "#888",
  card: "#222",
  surface: "#111",
  border: "#333",
  accent: "#09f",
  accentSoft: "#09f2",
  emerald: "#0f8",
  amber: "#fa0",
  danger: "#f00",
} as never;
const agents = [{ id: "agent-1", name: "Lead" } as never];

const { WorkspaceHubTabView } = await import("../src/components/agents/WorkspaceHubTabView");

function TrackedHub(props: Parameters<typeof WorkspaceHubTabView>[0]) {
  resetRecorded();
  return <WorkspaceHubTabView {...props} />;
}

async function renderHub(
  client: ReturnType<typeof makeClient>,
  initialSubTab: "brief" | "kanban" | "swarm" | "rag" | "canvas" = "kanban",
  filterThreadId: string | null = null,
) {
  await act(async () => {
    root.render(
      <TrackedHub
        client={client as never}
        agents={agents}
        sessionAdminPin=""
        palette={palette}
        initialSubTab={initialSubTab}
        filterThreadId={filterThreadId}
      />,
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
  if (!btn?.onPress) {
    throw new Error(
      `Button not found: ${String(match)}; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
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
  issueInput: findInput("New issue title")?.value ?? null,
  projectInput: findInput("New project name")?.value ?? null,
  artifactTitleInput: findInput("Artifact title")?.value ?? null,
  fullChipBorder: findPressable("Full Brief")?.borderColor ?? null,
  deltaChipBorder: findPressable("Delta")?.borderColor ?? null,
  doneChipBorder: findPressable("done")?.borderColor ?? null,
  inProgressChipBorder: findPressable("in progress")?.borderColor ?? null,
  searchDisabled: findPressable("Search")?.disabled ?? null,
});

const result: Record<string, unknown> = {};

if (scenario === "host-switch-state-reset") {
  await renderHub(clientA, "kanban");
  await typeInto("New issue title", "Draft on A");
  result.onA = snapshot();
  await renderHub(clientB, "kanban");
  result.onBPending = snapshot();
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "load-host-switch") {
  await renderHub(clientA, "kanban");
  await renderHub(clientB, "kanban");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "canvas-thread-switch") {
  await renderHub(clientA, "canvas", "thread-A");
  await click("+ New Artifact");
  await typeInto("Artifact title", "Draft A");
  await renderHub(clientA, "canvas", "thread-B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "subtab-switch-stale-load") {
  await renderHub(clientA, "brief");
  await click("Kanban");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "brief-mode-out-of-order") {
  await renderHub(clientA, "brief");
  await click("Delta");
  await click("Full Brief");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "brief-generate-double-tap") {
  await renderHub(clientA, "brief");
  const btn = findPressable("Generate Now");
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
} else if (scenario === "kanban-create-double-tap") {
  await renderHub(clientA, "kanban");
  await typeInto("New project name", "Proj Dup");
  const projBtn = findPressable("+ Project");
  await typeInto("New issue title", "Issue Dup");
  const issueBtn = findPressable("+ Issue");
  await act(async () => {
    projBtn?.onPress?.();
    projBtn?.onPress?.();
    issueBtn?.onPress?.();
    issueBtn?.onPress?.();
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "kanban-create-host-switch") {
  await renderHub(clientA, "kanban");
  await typeInto("New issue title", "Issue From A");
  await click("+ Issue");
  await renderHub(clientB, "kanban");
  await typeInto("New issue title", "Issue B draft");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "kanban-status-out-of-order") {
  await renderHub(clientA, "kanban");
  await click("in progress");
  await click("done");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "swarm-launch-double-tap") {
  await renderHub(clientA, "swarm");
  await typeInto("Swarm title", "Swarm Dup");
  await typeInto("Swarm goal", "Do work");
  const btn = findPressable("Launch Swarm");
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
} else if (scenario === "swarm-detail-out-of-order") {
  await renderHub(clientA, "swarm");
  await click("Swarm A 2");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "swarm-empty-clears-selected") {
  await renderHub(clientA, "swarm");
  result.onA = snapshot();
  await renderHub(clientB, "swarm");
  result.onB = snapshot();
} else if (scenario === "rag-search-host-switch") {
  await renderHub(clientA, "rag");
  await typeInto("Search docs", "secret");
  await click("Search");
  await renderHub(clientB, "rag");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "rag-search-error-handled") {
  await renderHub(clientA, "rag");
  await typeInto("Search docs", "fail");
  await click("Search");
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "canvas-save-double-tap") {
  await renderHub(clientA, "canvas", "thread-A");
  await click("+ New Artifact");
  await typeInto("Artifact title", "Plan Dup");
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
} else if (scenario === "happy-path-ok") {
  await renderHub(clientA, "kanban");
  await typeInto("New project name", "Alpha");
  await click("+ Project");
  await typeInto("New issue title", "Ship it");
  await click("+ Issue");
  await click("RAG");
  await typeInto("Search docs", "guide");
  await click("Search");
  result.after = snapshot();
}

await act(async () => {
  root.unmount();
});

console.log(JSON.stringify({ ...result, counts, unhandledError }));
