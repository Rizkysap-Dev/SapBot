// Isolate React Native and Expo mocks from the other Mobile tests.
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

const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;
const scheduledTimers = new Map<number, { fn: () => void; ms: number }>();
let nextTimerId = 1;
let totalLongTimersScheduled = 0;

Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms?: number) => {
    if ((ms ?? 0) >= 60_000) {
      const id = nextTimerId++;
      totalLongTimersScheduled += 1;
      scheduledTimers.set(id, { fn, ms: ms ?? 0 });
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return origSetTimeout(fn, ms);
  },
  clearTimeout: (id: ReturnType<typeof setTimeout>) => {
    const numId = id as unknown as number;
    if (scheduledTimers.has(numId)) {
      scheduledTimers.delete(numId);
      return;
    }
    origClearTimeout(id);
  },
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
    const props = (node as { props?: { children?: ReactNode } }).props;
    return flattenText(props?.children);
  }
  return "";
}

let unhandledError: string | null = null;
process.on("unhandledRejection", (reason) => {
  unhandledError = reason instanceof Error ? reason.message : String(reason);
});

const permPending = Promise.withResolvers<{ granted: boolean }>();
const preparePending = Promise.withResolvers<void>();
const stopPending = Promise.withResolvers<void>();
const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();

const audioModes: boolean[] = [];
const deletedFiles: string[] = [];
const voiceActivity: boolean[] = [];
const summarizeCalls: Array<{ host: string; kind: "audio" | "transcript"; title?: string }> = [];
const engageCalls: string[] = [];
let recordStarts = 0;
let recorderStops = 0;

const fakeRecorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: async () => {
    if (scenario === "unmount-during-prepare") {
      await preparePending.promise;
    }
  },
  record: () => {
    recordStarts += 1;
    fakeRecorder.isRecording = true;
    fakeRecorder.uri = `file:///cache/meeting-${recordStarts}.m4a`;
  },
  stop: async () => {
    recorderStops += 1;
    if (scenario === "stop-double-tap") {
      await stopPending.promise;
    }
    fakeRecorder.isRecording = false;
  },
};

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  ActivityIndicator: () => null,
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

mock.module("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => {
    if (scenario === "unmount-during-permission" || scenario === "start-double-tap") {
      return permPending.promise;
    }
    return { granted: true };
  },
  setAudioModeAsync: async (opts: { allowsRecording: boolean }) => {
    audioModes.push(opts.allowsRecording);
  },
  useAudioRecorder: () => fakeRecorder,
}));

mock.module("expo-file-system", () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    arrayBuffer = async () => new Uint8Array([1, 2, 3, 4]).buffer;
    delete = () => {
      deletedFiles.push(this.uri);
    };
  },
}));

const fakeI18n = { language: "en" as const, strings: {}, t: (en: string) => en };
mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

const setChatVoiceActive = (busy: boolean) => {
  voiceActivity.push(busy);
};
mock.module("../src/context/HostContext", () => ({
  useHost: () => ({ setChatVoiceActive }),
}));

mock.module("../src/components/MobileMotion", () => ({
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

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
}));

mock.module("../src/components/agents/shared", () => ({
  isAdminPinRequiredError: (err: unknown) =>
    /admin pin|403/i.test(err instanceof Error ? err.message : String(err ?? "")),
}));

mock.module("../src/components/ExpandableTextArea", () => ({
  ExpandableTextArea: ({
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

function makeClient(host: string) {
  return {
    listMeetingNotes: async () => {
      if (scenario === "load-notes-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "host-switch-recording-cleanup" && host === "B") {
        await pendingB.promise;
      }
      return [
        {
          id: "note-shared-1",
          title: `Note ${host}`,
          summary: `Summary ${host}`,
          actionItems: [],
        },
      ];
    },
    summarizeMeetingAudio: async (input: { title?: string; audioBase64?: string; transcript?: string }) => {
      summarizeCalls.push({
        host,
        kind: input.audioBase64 ? "audio" : "transcript",
        title: input.title,
      });
      if (
        (scenario === "summarize-audio-host-switch" ||
          scenario === "transcript-double-tap" ||
          scenario === "transcript-host-switch") &&
        host === "A"
      ) {
        await pendingA.promise;
      }
      return {
        id: `note-new-${host}-${summarizeCalls.length}`,
        title: input.title || `Generated ${host}`,
        summary: `Summarized ${host}`,
        actionItems: [],
      };
    },
    deleteMeetingNote: async () => {
      if (scenario === "delete-note-error-handled") {
        throw new Error("Delete note failed");
      }
      if (scenario === "delete-note-host-switch" && host === "A") {
        await pendingA.promise;
      }
      return true;
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");
const agents = [{ id: "agent-1", name: "Lead" } as never];
const palette = {
  mode: "dark",
  text: "#fff",
  textMuted: "#888",
  surface: "#111",
  border: "#333",
  borderStrong: "#444",
  accent: "#09f",
  emerald: "#0f8",
  danger: "#f00",
} as never;
const strings = {
  estopSectionTitle: "Emergency Stop",
  estopEngagedBanner: "ESTOP Engaged",
  estopReleaseBtn: "Release ESTOP",
  estopEngageBtn: "Engage ESTOP",
  meetingsSectionTitle: "Meeting Notes",
  chatMicPermDictation: "Mic permission needed",
  deleteText: "Delete",
} as never;
const styles = {
  card: {},
  cardEyebrow: {},
  rowBetween: {},
  kvTitle: {},
  pillBtn: {},
  pillBtnText: {},
  disabled: {},
  divider: {},
  muted: {},
} as never;

const { EstopAndMeetingsSection } = await import("../src/components/settings/EstopAndMeetingsSection");

async function renderSection(client: ReturnType<typeof makeClient> | null) {
  await act(async () => {
    root.render(
      <EstopAndMeetingsSection
        client={client as never}
        agents={agents}
        estopStatus={{ engaged: false, engagedAt: null, reason: null } as never}
        sessionAdminPin=""
        palette={palette}
        strings={strings}
        styles={styles}
        onSetSessionAdminPin={noop}
        onEngageEstop={async (reason) => {
          engageCalls.push(reason ?? "");
          if (scenario === "estop-double-tap-and-ok") {
            await pendingA.promise;
          }
          return { engaged: true, engagedAt: "2026-12-28T00:00:00Z", reason: reason ?? null } as never;
        }}
        onReleaseEstop={async () => ({ engaged: false, engagedAt: null, reason: null }) as never}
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
  titleInput: findInput("Meeting title")?.value ?? null,
  transcriptInput: findInput("meeting transcript")?.value ?? null,
});

const result: Record<string, unknown> = {};
await renderSection(clientA);

if (scenario === "max-duration-stops-and-summarizes") {
  await click("Record Meeting Audio");
  const timerEntry = [...scheduledTimers.values()][0];
  scheduledTimers.clear();
  await act(async () => {
    timerEntry?.fn();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "unmount-during-permission") {
  await click("Record Meeting Audio");
  await act(async () => {
    root.unmount();
  });
  result.unmounted = true;
  await act(async () => {
    permPending.resolve({ granted: true });
    await Promise.resolve();
    await Promise.resolve();
  });
} else if (scenario === "unmount-during-prepare") {
  await click("Record Meeting Audio");
  await act(async () => {
    root.unmount();
  });
  result.unmounted = true;
  await act(async () => {
    preparePending.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
} else if (scenario === "start-double-tap") {
  const btn = findPressable("Record Meeting Audio");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    permPending.resolve({ granted: true });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "stop-double-tap") {
  await click("Record Meeting Audio");
  const btn = findPressable("Stop & Summarize Audio");
  await act(async () => {
    btn?.onPress?.();
    btn?.onPress?.();
  });
  await act(async () => {
    stopPending.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "host-switch-recording-cleanup") {
  await typeInto("Meeting title", "Meeting A");
  await click("Record Meeting Audio");
  await renderSection(clientB);
  result.onBPending = snapshot();
  result.activeTimersAfterSwitch = scheduledTimers.size;
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "load-notes-host-switch") {
  await renderSection(clientB);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "summarize-audio-host-switch") {
  await click("Record Meeting Audio");
  await click("Stop & Summarize Audio");
  await renderSection(clientB);
  await typeInto("Meeting title", "Title B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "transcript-double-tap") {
  await typeInto("meeting transcript", "We decided to ship v1.");
  const btn = findPressable("Summarize Text to Memory");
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
} else if (scenario === "transcript-host-switch") {
  await typeInto("Meeting title", "Title A");
  await typeInto("meeting transcript", "Transcript A");
  await click("Summarize Text to Memory");
  await renderSection(clientB);
  await typeInto("Meeting title", "Title B");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "delete-note-error-handled") {
  await click("Delete");
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "delete-note-host-switch") {
  await click("Delete");
  await renderSection(clientB);
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "estop-double-tap-and-ok") {
  const btn = findPressable("Engage ESTOP");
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
} else if (scenario === "record-and-summarize-ok") {
  await typeInto("Meeting title", "Weekly Sync");
  await click("Record Meeting Audio");
  await click("Stop & Summarize Audio");
  result.after = snapshot();
}

if (!result.unmounted) {
  await act(async () => {
    root.unmount();
  });
}

console.log(
  JSON.stringify({
    ...result,
    audioModes,
    deletedFiles,
    voiceActivity,
    summarizeCalls,
    engageCalls,
    recordStarts,
    recorderStops,
    stillRecording: fakeRecorder.isRecording,
    remainingLongTimers: scheduledTimers.size,
    totalLongTimersScheduled,
    unhandledError,
  }),
);
