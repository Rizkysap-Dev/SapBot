// Isolate React Native, Expo Audio, and Host mocks from the other Mobile tests.
import { mock } from "bun:test";
import type {
  Agent,
  InteractionRequest,
  PersonalSettings,
  ResolveInteractionInput,
  WsServerEvent,
} from "@sapbot/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { AdminPinPrompt } from "../src/client";

const scenario = process.argv[2] ?? "";
const platformOs = (process.argv[3] === "web" ? "web" : "ios") as "ios" | "web";

const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  __DEV__: false,
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

// Deterministic timer registry so we can inspect/fire 220ms and 10s timers without sleeping.
const pendingTimers = new Map<number, { fn: () => void; ms: number }>();
let nextTimerId = 1;
(globalThis as unknown as { setTimeout: unknown; clearTimeout: unknown }).setTimeout = (
  fn: () => void,
  ms = 0,
) => {
  const id = nextTimerId++;
  pendingTimers.set(id, { fn, ms });
  return id;
};
(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = (id: number) => {
  pendingTimers.delete(id);
};

function runTimers(filterMs?: number) {
  const entries = [...pendingTimers.entries()];
  for (const [id, entry] of entries) {
    if (filterMs !== undefined && entry.ms !== filterMs) continue;
    pendingTimers.delete(id);
    entry.fn();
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
  accessibilityLabel: string;
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (v: string) => void;
  onSubmitEditing?: () => void;
}

type Resolve = (input: ResolveInteractionInput) => Promise<void>;
const cards = new Map<string, Resolve>();
const prompts: Array<AdminPinPrompt | undefined> = [];
const pendingDecision = Promise.withResolvers<void>();
const pendingSend = Promise.withResolvers<void>();
const pendingTranscript = Promise.withResolvers<void>();
let locked = false;
let unlockInside: boolean | undefined;
function Unlock() {
  unlockInside = recorded.insideModal;
  return null;
}

const recorded = {
  triggerPressables: [] as RecordedPressable[],
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
  markdowns: [] as string[],
  modalVisible: false,
  insideModal: false,
};

function resetModalRecorded() {
  cards.clear();
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
  recorded.markdowns.length = 0;
  recorded.modalVisible = false;
}

function resetTriggerRecorded() {
  recorded.triggerPressables.length = 0;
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

const rootMarker = { __hudRoot: true };

// Audio & file mocks
const pendingPermission = Promise.withResolvers<{ granted: boolean }>();
const pendingStopVoiceA = Promise.withResolvers<void>();
const pendingStandbyA = Promise.withResolvers<PersonalSettings>();
const pendingSynth1 = Promise.withResolvers<{ ok: boolean; audioBase64?: string; mimeType?: string }>();
const pendingSynth2 = Promise.withResolvers<{ ok: boolean; audioBase64?: string; mimeType?: string }>();

const audioStats = {
  permissionCalls: 0,
  prepareCalls: 0,
  recordCalls: 0,
  stopCalls: 0,
  audioModes: [] as Array<{ allowsRecording?: boolean }>,
  playerPlayCalls: 0,
  playerPauseCalls: 0,
  deletedFiles: [] as string[],
};

const fakeNativeRecorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: async () => {
    audioStats.prepareCalls += 1;
  },
  record: () => {
    audioStats.recordCalls += 1;
    fakeNativeRecorder.isRecording = true;
    fakeNativeRecorder.uri = "file:///tmp/recorded-cmd.m4a";
  },
  stop: async () => {
    audioStats.stopCalls += 1;
    fakeNativeRecorder.isRecording = false;
  },
  getStatus: () => ({ metering: -10 }),
};

let playerStatusState = {
  playing: false,
  didJustFinish: false,
  currentTime: 0,
  duration: 2,
};

const fakeNativePlayer = {
  replace: (_uri: string) => {},
  play: () => {
    audioStats.playerPlayCalls += 1;
    playerStatusState = { playing: true, didJustFinish: false, currentTime: 0.5, duration: 2 };
  },
  pause: () => {
    audioStats.playerPauseCalls += 1;
    playerStatusState = { ...playerStatusState, playing: false };
  },
};

mock.module("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => {
    audioStats.permissionCalls += 1;
    if (scenario === "native-recording-double-tap-guard" || scenario === "pin-permission") {
      return await pendingPermission.promise;
    }
    return { granted: true };
  },
  setAudioModeAsync: async (mode: { allowsRecording?: boolean }) => {
    audioStats.audioModes.push(mode);
  },
  useAudioRecorder: () => fakeNativeRecorder,
  useAudioPlayer: () => fakeNativePlayer,
  useAudioPlayerStatus: () => playerStatusState,
}));

mock.module("expo-file-system", () => ({
  Paths: { cache: "file:///tmp" },
  File: class FakeExpoFile {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    write(_bytes: Uint8Array) {}
    async arrayBuffer() {
      return new Uint8Array([1, 2, 3, 4]).buffer;
    }
    delete() {
      audioStats.deletedFiles.push(this.uri);
    }
  },
}));

mock.module("expo-router", () => ({
  router: { push: () => {} },
}));

mock.module("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children?: ReactNode }) => children ?? null,
  SafeAreaView: ({ children }: { children?: ReactNode }) => children ?? null,
}));

// Web Audio / MediaRecorder globals for web scenarios
const webStats = {
  recorderStartCalls: 0,
  tracksStopped: 0,
  audioInstances: [] as Array<{
    src?: string;
    playCalls: number;
    pauseCalls: number;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  }>,
};

if (platformOs === "web") {
  Object.assign(globalThis, {
    navigator: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => {
                webStats.tracksStopped += 1;
              },
            },
          ],
        }),
      },
    },
    MediaRecorder: class FakeMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable:
        | ((ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void)
        | null = null;
      onstop: (() => void) | null = null;
      static isTypeSupported() {
        return true;
      }
      start() {
        webStats.recorderStartCalls += 1;
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({
          data: {
            size: 4,
            arrayBuffer: async () => new Uint8Array([10, 20, 30, 40]).buffer,
          },
        });
        this.onstop?.();
      }
    },
    Audio: class FakeWebAudio {
      src?: string;
      playCalls = 0;
      pauseCalls = 0;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(src?: string) {
        this.src = src;
        webStats.audioInstances.push(this);
      }
      async play() {
        this.playCalls += 1;
      }
      pause() {
        this.pauseCalls += 1;
      }
    },
  });
}

mock.module("react-native", () => ({
  Platform: { OS: platformOs },
  Alert: {},
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ActivityIndicator: () => null,
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => children ?? null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  Modal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => {
    resetModalRecorded();
    recorded.modalVisible = visible;
    recorded.insideModal = visible;
    return visible ? children : null;
  },
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === rootMarker) {
      resetTriggerRecorded();
      recorded.insideModal = false;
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
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({
      label: flattenText(children),
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    });
    return children ?? null;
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

const fakeStrings = {
  chatAgentFallback: "Agent",
  voiceToolChecking: "Checking",
  voiceToolDelegating: "Delegating",
  voiceToolCallingMcp: "Calling MCP",
  voiceToolSearchingWeb: "Searching web",
  voiceToolRunning: "Running tool",
  voiceTriggerA11y: "Open Voice HUD",
  voiceDefaultThinker: "Default Thinker",
  voiceTtsUnavailable: "TTS unavailable",
  voiceWakeCommandPrompt: "Hello Sap",
  voiceNoAgentReady: "No agent ready",
  voiceSendFailed: "Voice send failed",
  voiceEmptyRecording: "Empty recording",
  voiceTranscribeFailed: "Transcribe failed",
  voiceNoSpeechRetry: "No speech detected",
  voiceMicPermissionRequired: "Mic permission required",
  voiceMicStartFailed: "Mic start failed",
  voiceWebHttpsRequired: "HTTPS required",
  voiceEmptyRecordingRetry: "Empty recording retry",
  voiceNoSpeechDetected: "No speech detected",
  voiceMicDenied: "Mic denied",
  voiceStatusListening: "Listening...",
  voiceStatusTranscribing: "Transcribing...",
  voiceStatusThinking: "Thinking...",
  voiceStatusSpeaking: "Speaking...",
  voiceStatusStandby: "Standby ready",
  voiceStatusIdle: "Tap mic to speak",
  voiceTitleFallback: "Voice Mode",
  voiceToggleStandbyA11y: "Toggle Standby",
  voiceStandbyOn: "Standby ON",
  voiceStandby: "Standby",
  voiceTypeTextA11y: "Type text",
  voiceCloseModeA11y: "Close header",
  voiceHintResearch: "Run diagnostics",
  voiceHintServerVps: "Check VPS",
  voiceHintServerMac: "Check Mac",
  voiceQuickInputPlaceholder: "Type a command...",
  voiceSendTextA11y: "Send text",
  voiceStopSpeechA11y: "Stop speech",
  voiceTurnOffStandbyA11y: "Toggle standby dock",
  voiceMute: "Mute",
  voiceFinishSpeakA11y: "Finish speaking",
  voiceStartSpeakA11y: "Start speaking",
  voiceProcess: "Processing",
  voiceSpeak: "Speak",
  voiceCloseScreenA11y: "Close Voice HUD",
  send: "Send",
  close: "Close",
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
  MOBILE_ACCENT_HEX: { sky: "#3B9EFF" },
  useHorizonPalette: () => ({ mode: "dark" }),
}));

mock.module("../src/utils/chatHelpers", () => ({
  getNativeAudioMime: () => "audio/mp4",
}));

mock.module("../src/components/AppPinLockGate", () => ({
  useAppPinLock: () => ({ locked }),
}));

mock.module("../src/components/MobileBotAvatar", () => ({
  MobileBotAvatar: () => null,
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: () => null,
}));

mock.module("../src/components/MobileInteractionCard", () => ({
  MobileInteractionCard: ({ request, onResolve }: { request: InteractionRequest; onResolve: Resolve }) => {
    cards.set(request.id, onResolve);
    return null;
  },
}));

mock.module("../src/components/MobileMarkdown", () => ({
  MobileMarkdown: ({ content }: { content: string }) => {
    recorded.markdowns.push(content);
    return null;
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: () => {},
  MotionPulseDot: () => null,
  MotionPressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    const entry = {
      label: flattenText(children),
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    };
    if (recorded.insideModal) {
      recorded.pressables.push(entry);
    } else {
      recorded.triggerPressables.push(entry);
    }
    return children ?? null;
  },
}));

mock.module("../src/components/SpectralHorizonMobile", () => ({
  SpectralHorizonMobile: () => null,
}));

// HostContext mock state controlled per render
const wsListeners = new Set<(event: WsServerEvent) => void>();
const sentCommands: string[] = [];
let transcribeCalls = 0;
let synthCallNum = 0;

function makeClient(hostId: "A" | "B") {
  return {
    getPersonalSettings: async (): Promise<PersonalSettings> =>
      ({
        voiceWakeWordEnabled: scenario.startsWith("pin-standby"),
        voiceAutoSpeak: true,
      }) as PersonalSettings,
    updatePersonalSettings: async (patch: Partial<PersonalSettings>): Promise<PersonalSettings> => {
      if (scenario === "standby-toggle-stale-host-switch" && hostId === "A") {
        return await pendingStandbyA.promise;
      }
      return {
        voiceWakeWordEnabled: Boolean(patch.voiceWakeWordEnabled),
        voiceAutoSpeak: true,
      } as PersonalSettings;
    },
    stopVoice: async () => {
      if (
        (scenario === "native-close-during-stop-voice-aborts-record" ||
          scenario === "dispatch-abort-on-close-during-stop-voice" ||
          scenario === "dispatch-double-tap-guard") &&
        hostId === "A"
      ) {
        await pendingStopVoiceA.promise;
      }
      return { ok: true };
    },
    transcribeVoice: async () => {
      transcribeCalls += 1;
      if (scenario === "pin-transcribing") await pendingTranscript.promise;
      if (scenario === "web-command-recording-actually-starts") {
        return { ok: true, transcript: "Hai Sap deploy staging" };
      }
      if (scenario === "active-host-streaming-and-tts-happy-path") {
        return { ok: true, transcript: "Hey Sap check logs" };
      }
      return { ok: true, transcript: "Hai Sap check server status" };
    },
    sendMessage: async (_agentId: string, prompt: string) => {
      sentCommands.push(prompt);
      if (scenario === "pin-send-failure") {
        await pendingSend.promise;
        throw new Error("Send failed");
      }
      return { ok: true };
    },
    synthesizeVoice: async () => {
      synthCallNum += 1;
      if (scenario === "stale-tts-does-not-clear-newer-speaking-or-play") {
        if (synthCallNum === 1) return await pendingSynth1.promise;
        return await pendingSynth2.promise;
      }
      return { ok: true, audioBase64: "AAAA", mimeType: "audio/mp4" };
    },
    speakVoice: async () => ({ ok: true }),
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");

let currentHostState: {
  host: { id: string; mode: string } | null;
  hostPlatform: string;
  client: unknown;
  agents: Agent[];
  personalSettings: PersonalSettings | null;
  pendingInteractions: InteractionRequest[];
  pendingAdminPinChallenge?: { id: string } | null;
  resolveInteraction: (
    input: ResolveInteractionInput,
    pin?: string | null,
    prompt?: AdminPinPrompt,
  ) => Promise<void>;
  isChatVoiceActive: () => boolean;
  wsConnectedEpoch: number;
  subscribeEvents: (listener: (ev: WsServerEvent) => void) => () => void;
} = {
  host: { id: "host-A", mode: "mac" },
  hostPlatform: "darwin",
  client: clientA,
  agents: [
    {
      id: "agent-coord",
      name: "Sap Coord",
      providerId: "openai",
      model: "gpt-4o",
      reasoningEffort: "medium",
      accent: "sky",
      avatarShape: "bulat",
    } as Agent,
  ],
  personalSettings: { voiceWakeWordEnabled: false, voiceAutoSpeak: true } as PersonalSettings,
  pendingInteractions: [],
  resolveInteraction: async (_input, _pin, prompt) => {
    prompts.push(prompt);
    await pendingDecision.promise;
    if (scenario === "approval-error") throw new Error("Host only");
  },
  isChatVoiceActive: () => false,
  wsConnectedEpoch: 1,
  subscribeEvents: (listener) => {
    wsListeners.add(listener);
    return () => wsListeners.delete(listener);
  },
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostState,
}));

function findButton(fragment: string): RecordedPressable {
  const all = [...recorded.pressables, ...recorded.triggerPressables];
  const found = all.find((p) => p.accessibilityLabel.includes(fragment) || p.label.includes(fragment));
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}; available=${all.map((p) => `${p.label}[${p.accessibilityLabel}]`).join(" | ")}`,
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

function emitWs(event: WsServerEvent) {
  act(() => {
    for (const listener of [...wsListeners]) {
      listener(event);
    }
  });
}

async function main() {
  const { View } = await import("react-native");
  const { MobileVoiceHudProvider, MobileVoiceHudTrigger } = await import(
    "../src/components/MobileVoiceHudModal"
  );

  const renderApp = (hostId: "A" | "B" = "A") => {
    currentHostState = {
      ...currentHostState,
      host: { id: `host-${hostId}`, mode: "mac" },
      client: hostId === "A" ? clientA : clientB,
      personalSettings: {
        voiceWakeWordEnabled: scenario.startsWith("pin-standby"),
        voiceAutoSpeak: true,
      } as PersonalSettings,
    };
    act(() => {
      root.render(
        <View style={rootMarker as never}>
          <MobileVoiceHudProvider adminUnlockModal={<Unlock />}>
            <MobileVoiceHudTrigger />
          </MobileVoiceHudProvider>
        </View>,
      );
    });
  };

  const request = {
    id: "first",
    kind: "permission",
    status: "pending",
    agentId: "agent-coord",
    actionSummary: "Review task",
  } as InteractionRequest;
  if (scenario.startsWith("approval-")) {
    currentHostState.pendingInteractions = [
      request,
      { ...request, id: "other", agentId: "other-agent" },
      { ...request, id: "done", status: "resolved" },
    ];
    if (scenario === "approval-no-agent") currentHostState.agents = [];
  }
  renderApp("A");
  await flush();

  if (scenario.startsWith("approval-")) {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    const visibleCards = [...cards.keys()];
    const submit = cards.get("first");
    if (!submit || scenario === "approval-no-agent") {
      console.log(JSON.stringify({ visibleCards }));
      return;
    }
    const input = { interactionId: "first", approved: true };
    const errors: string[] = [];
    const send = (resolve: Resolve) => void resolve(input).catch((err) => errors.push(err.message));
    act(() => send(submit));
    await flush();
    switch (scenario) {
      case "approval-close":
        act(() => findButton("Close Voice HUD").onPress?.());
        break;
      case "approval-host":
        renderApp("B");
        renderApp("A");
        break;
      case "approval-lock":
        locked = true;
        renderApp();
        break;
      case "approval-switch":
        currentHostState.agents = [{ ...currentHostState.agents[0], id: "other-agent" }];
        renderApp();
        break;
      case "approval-resolved":
        currentHostState.pendingInteractions = [];
        renderApp();
        break;
      case "approval-refresh":
        currentHostState.agents = currentHostState.agents.map((agent) => ({ ...agent }));
        currentHostState.pendingInteractions = [{ ...request }];
        renderApp();
        break;
      case "approval-unmount":
        act(() => root.unmount());
        break;
      case "approval-double":
        act(() => send(submit));
        break;
    }
    await flush();
    pendingDecision.resolve();
    await flush();
    if (scenario === "approval-close" || scenario === "approval-host") {
      act(() => findButton("Open Voice HUD").onPress?.());
      await flush();
      act(() => send(submit));
      await flush();
      const reopened = cards.get("first");
      if (reopened) act(() => send(reopened));
      await flush();
    }
    console.log(
      JSON.stringify({
        visibleCards,
        currentCards: [...cards.keys()],
        errors,
        label: prompts[0]?.label,
        aborted: prompts.map((prompt) => prompt?.signal.aborted ?? false),
      }),
    );
    return;
  }

  if (scenario.startsWith("pin-")) {
    const outside = unlockInside === false;
    const standby = scenario.startsWith("pin-standby");
    if (!standby) act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    const start = standby ? undefined : findButton("Start speaking").onPress;
    if (scenario === "pin-send-failure") {
      act(() => findButton("Run diagnostics").onPress?.());
      await flush();
    } else if (!standby && scenario !== "pin-timer") {
      act(() => runTimers(220));
      await flush();
    }
    if (scenario === "pin-transcribing") {
      act(() => findButton("Finish speaking").onPress?.());
      await flush();
    }
    if (scenario === "pin-standby-active") {
      act(() => runTimers(600));
      await flush();
    }
    const started = audioStats.recordCalls + webStats.recorderStartCalls;
    currentHostState.pendingAdminPinChallenge = { id: "prompt" };
    renderApp();
    await flush();
    const inside = unlockInside;
    act(() => runTimers(220));
    act(() => runTimers(600));
    await flush();
    if (scenario === "pin-timer") act(() => start?.());
    await flush();
    const during = audioStats.recordCalls + webStats.recorderStartCalls;
    const stopped = audioStats.stopCalls + webStats.tracksStopped;
    currentHostState.pendingAdminPinChallenge = null;
    renderApp();
    await flush();
    pendingPermission.resolve({ granted: true });
    pendingTranscript.resolve();
    pendingSend.resolve();
    await flush();
    const after = audioStats.recordCalls + webStats.recorderStartCalls;
    if (standby) act(() => runTimers(600));
    if (scenario === "pin-timer" && !after) act(() => findButton("Start speaking").onPress?.());
    await flush();
    console.log(
      JSON.stringify({
        outside,
        inside,
        started,
        during,
        stopped,
        after,
        transcribeCalls,
        sentCommands,
        discarded: audioStats.deletedFiles.includes("file:///tmp/recorded-cmd.m4a"),
        sendError: recorded.texts.includes("Send failed"),
        thinking: recorded.texts.includes("Thinking..."),
        resumed: audioStats.recordCalls + webStats.recorderStartCalls,
      }),
    );
    return;
  }

  if (scenario === "native-command-recording-actually-starts") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    act(() => runTimers(220));
    await flush();
    const statusWhileRecording = recorded.texts.find((t) => t === "Listening...") ?? null;
    act(() => findButton("Finish speaking").onPress?.());
    await flush();
    console.log(
      JSON.stringify({
        prepareCalls: audioStats.prepareCalls,
        recordCalls: audioStats.recordCalls,
        statusWhileRecording,
        transcribeCalls,
        sentCommands,
      }),
    );
    return;
  }

  if (scenario === "web-command-recording-actually-starts") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    act(() => runTimers(220));
    await flush();
    const tracksStoppedBeforeUserStop = webStats.tracksStopped;
    act(() => findButton("Finish speaking").onPress?.());
    await flush();
    console.log(
      JSON.stringify({
        webRecorderStartCalls: webStats.recorderStartCalls,
        tracksStoppedBeforeUserStop,
        transcribeCalls,
        sentCommands,
      }),
    );
    return;
  }

  if (scenario === "native-recording-double-tap-guard") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    // Clear auto-record timer so we drive Start Speaking explicitly via rapid double-tap
    pendingTimers.clear();
    const speakBtn = findButton("Start speaking");
    act(() => {
      speakBtn.onPress?.();
      speakBtn.onPress?.();
    });
    await flush();
    pendingPermission.resolve({ granted: true });
    await flush();
    console.log(
      JSON.stringify({
        permissionCalls: audioStats.permissionCalls,
        prepareCalls: audioStats.prepareCalls,
        recordCalls: audioStats.recordCalls,
      }),
    );
    return;
  }

  if (scenario === "native-close-during-stop-voice-aborts-record") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Start speaking").onPress?.());
    // Close HUD while stopVoice is still pending
    act(() => findButton("Close Voice HUD").onPress?.());
    pendingStopVoiceA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        permissionCalls: audioStats.permissionCalls,
        recordCalls: audioStats.recordCalls,
      }),
    );
    return;
  }

  if (scenario === "open-auto-record-timer-cancelled-on-close") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    act(() => findButton("Close Voice HUD").onPress?.());
    await flush();
    // Even if user reopens OR if timer fires, the old 220ms timer must have been cleared
    act(() => runTimers(220));
    await flush();
    console.log(
      JSON.stringify({
        permissionCalls: audioStats.permissionCalls,
        recordCalls: audioStats.recordCalls,
      }),
    );
    return;
  }

  if (scenario === "dispatch-abort-on-close-during-stop-voice") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Run diagnostics").onPress?.());
    act(() => findButton("Close Voice HUD").onPress?.());
    pendingStopVoiceA.resolve();
    await flush();
    console.log(JSON.stringify({ sentCommands }));
    return;
  }

  if (scenario === "dispatch-double-tap-guard") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    const hintBtn = findButton("Run diagnostics");
    act(() => {
      hintBtn.onPress?.();
      hintBtn.onPress?.();
    });
    pendingStopVoiceA.resolve();
    await flush();
    console.log(JSON.stringify({ sentCommands }));
    return;
  }

  if (scenario === "host-switch-resets-hud-and-stops-recording") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    // Dispatch a unique command on Host A, receive an answer, type a quick draft, and start recording
    act(() => findButton("Type text").onPress?.());
    act(() => findInput("Type a command...").onChangeText?.("Host A secret transcript"));
    act(() => findButton("Send text").onPress?.());
    await flush();
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-a-1",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "Answer from Host A",
        toolCalls: [],
      },
    } as unknown as WsServerEvent);
    await flush();
    act(() => findButton("Type text").onPress?.());
    act(() => findInput("Type a command...").onChangeText?.("Secret Draft A"));
    act(() => findButton("Start speaking").onPress?.());
    await flush();

    const stopsBefore = audioStats.stopCalls;
    audioStats.audioModes.length = 0;

    // Switch to Host B
    renderApp("B");
    await flush();
    const modalVisibleOnHostB = recorded.modalVisible;
    const recorderStoppedOnSwitch = audioStats.stopCalls > stopsBefore && !fakeNativeRecorder.isRecording;
    const audioModeResetOnSwitch = audioStats.audioModes.some((m) => m.allowsRecording === false);

    // Reopen HUD on Host B to verify Host A's transcript, answer, and quick draft were cleared
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    const reopenedHasHostATranscript = recorded.texts.some((t) => t.includes("Host A secret transcript"));
    const reopenedHasHostAAnswer = recorded.markdowns.some((m) => m.includes("Answer from Host A"));
    act(() => findButton("Type text").onPress?.());
    const reopenedQuickDraft = findInput("Type a command...").value;

    console.log(
      JSON.stringify({
        modalVisibleOnHostB,
        recorderStoppedOnSwitch,
        audioModeResetOnSwitch,
        reopenedHasHostATranscript,
        reopenedHasHostAAnswer,
        reopenedQuickDraft,
      }),
    );
    return;
  }

  if (scenario === "standby-toggle-stale-host-switch") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Toggle Standby").onPress?.());
    renderApp("B");
    await flush();
    pendingStandbyA.resolve({ voiceWakeWordEnabled: true, voiceAutoSpeak: true } as PersonalSettings);
    await flush();
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    console.log(
      JSON.stringify({
        standbyOnHostB: recorded.texts.includes("Standby ON"),
      }),
    );
    return;
  }

  if (scenario === "stale-tts-does-not-clear-newer-speaking-or-play") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Run diagnostics").onPress?.());
    await flush();
    // Reply #1 triggers synthesizeVoice #1 (blocked on pendingSynth1)
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-1",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "First reply",
        toolCalls: [],
      },
    } as unknown as WsServerEvent);
    await flush();
    // Reply #2 starts via a new command and completes -> synthesizeVoice #2 resolves & plays
    act(() => findButton("Type text").onPress?.());
    act(() => findInput("Type a command...").onChangeText?.("Second prompt"));
    act(() => findButton("Send text").onPress?.());
    await flush();
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-2",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "Second reply",
        toolCalls: [],
      },
    } as unknown as WsServerEvent);
    pendingSynth2.resolve({ ok: true, audioBase64: "BBBB", mimeType: "audio/mp4" });
    await flush();
    // Now stale Reply #1's synthesizeVoice resolves late!
    pendingSynth1.resolve({ ok: true, audioBase64: "AAAA", mimeType: "audio/mp4" });
    await flush();
    console.log(
      JSON.stringify({
        playerPlayCalls: audioStats.playerPlayCalls,
        stillSpeakingAfterStaleResolves: recorded.texts.includes("Mute"),
      }),
    );
    return;
  }

  if (scenario === "stale-web-audio-onended-ignored") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Run diagnostics").onPress?.());
    await flush();
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-w-1",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "Web reply 1",
        toolCalls: [],
      },
    } as unknown as WsServerEvent);
    await flush();
    const firstAudio = webStats.audioInstances[0];

    act(() => findButton("Type text").onPress?.());
    act(() => findInput("Type a command...").onChangeText?.("Second web prompt"));
    act(() => findButton("Send text").onPress?.());
    await flush();
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-w-2",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "Web reply 2",
        toolCalls: [],
      },
    } as unknown as WsServerEvent);
    await flush();
    const secondAudio = webStats.audioInstances[1];

    // Stale firstAudio.onended fires after secondAudio is playing
    act(() => {
      firstAudio?.onended?.();
    });
    await flush();
    const stillSpeakingAfterOldEnded = recorded.texts.includes("Mute");

    act(() => {
      secondAudio?.onended?.();
    });
    await flush();
    const speakingAfterNewEnded = recorded.texts.includes("Mute");

    console.log(
      JSON.stringify({
        stillSpeakingAfterOldEnded,
        speakingAfterNewEnded,
      }),
    );
    return;
  }

  if (scenario === "ws-delta-ignored-when-hud-closed-or-idle") {
    // First run one command so activeCoordinatorIdRef was populated, then close HUD
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    act(() => findButton("Run diagnostics").onPress?.());
    await flush();
    act(() => findButton("Close Voice HUD").onPress?.());
    await flush();

    // Unrelated chat delta arrives for the same coordinator agent while HUD is closed
    emitWs({
      type: "message.delta",
      agentId: "agent-coord",
      messageId: "unrelated-msg",
      textDelta: "Private chat leak",
      toolCall: { id: "tc-1", name: "web_search", input: "{}" },
    } as unknown as WsServerEvent);
    await flush();

    // Reopen HUD and check that unrelated chat text/badge did NOT leak into HUD
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    pendingTimers.clear();
    console.log(
      JSON.stringify({
        answerVisibleAfterUnrelatedDelta: recorded.markdowns.some((m) => m.includes("Private chat leak")),
        toolBadgeVisibleAfterUnrelatedDelta: recorded.texts.some((t) => t.includes("Searching web")),
      }),
    );
    return;
  }

  if (scenario === "unmount-cleans-recording-and-timers") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    act(() => runTimers(220));
    await flush();
    const stopsBefore = audioStats.stopCalls;
    const pausesBefore = audioStats.playerPauseCalls;
    audioStats.audioModes.length = 0;

    act(() => {
      root.unmount();
    });
    await flush();
    console.log(
      JSON.stringify({
        recorderStoppedOnUnmount: audioStats.stopCalls > stopsBefore && !fakeNativeRecorder.isRecording,
        audioModeResetOnUnmount: audioStats.audioModes.some((m) => m.allowsRecording === false),
        playerPausedOnUnmount: audioStats.playerPauseCalls > pausesBefore,
        pendingTimersAfterUnmount: pendingTimers.size,
      }),
    );
    return;
  }

  if (scenario === "active-host-streaming-and-tts-happy-path") {
    act(() => findButton("Open Voice HUD").onPress?.());
    await flush();
    act(() => runTimers(220));
    await flush();
    act(() => findButton("Finish speaking").onPress?.());
    await flush();

    emitWs({
      type: "message.created",
      message: { id: "msg-hp", agentId: "agent-coord", role: "assistant" },
    } as unknown as WsServerEvent);
    emitWs({
      type: "message.delta",
      agentId: "agent-coord",
      messageId: "msg-hp",
      textDelta: "<spoken>All clear.</spoken>Detailed **markdown** report.",
      toolCall: { id: "tc-hp", name: "web_search", input: "{}" },
    } as unknown as WsServerEvent);
    emitWs({
      type: "message.completed",
      message: {
        id: "msg-hp",
        agentId: "agent-coord",
        role: "assistant",
        status: "done",
        content: "<spoken>All clear.</spoken>Detailed **markdown** report.",
        toolCalls: [{ id: "tc-hp", name: "web_search", input: "{}" }],
      },
    } as unknown as WsServerEvent);
    await flush();

    const displayedMarkdown = recorded.markdowns[recorded.markdowns.length - 1] ?? "";
    const hasToolBadge = recorded.texts.some((t) => t.includes("Searching web"));
    const speakingWhilePlaying = recorded.texts.includes("Mute");

    playerStatusState = { playing: false, didJustFinish: true, currentTime: 2, duration: 2 };
    renderApp("A");
    await flush();

    console.log(
      JSON.stringify({
        sentCommands,
        displayedMarkdown,
        hasToolBadge,
        playerPlayCalls: audioStats.playerPlayCalls,
        speakingWhilePlaying,
        speakingAfterFinish: recorded.texts.includes("Mute"),
        tempReplyDeleted: audioStats.deletedFiles.some((f) => f.includes("sapbot-voice-reply-")),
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
