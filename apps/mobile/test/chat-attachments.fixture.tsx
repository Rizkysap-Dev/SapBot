// Isolate Expo mocks from the other Mobile tests.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop });
const pending = Promise.withResolvers<void>();
const uploads: string[] = [];
const shares: string[] = [];
const fallback: string[] = [];
let removed = 0;
const platform = { OS: scenario?.startsWith("web") ? "web" : "ios" };
mock.module("react-native", () => ({ Platform: platform, Alert: {}, Share: {} }));
mock.module("expo-sharing", () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => shares.push(uri),
}));
mock.module("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri = "temp";
    write = noop;
    delete = () => removed++;
    arrayBuffer = async () => new ArrayBuffer(2);
  },
}));
mock.module("expo-document-picker", () => ({
  getDocumentAsync: async () => {
    await pending.promise;
    return { assets: [{ name: "file", uri: "local" }] };
  },
}));
mock.module("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
  launchImageLibraryAsync: async () => {
    await pending.promise;
    return { assets: [{ fileName: "photo", base64: "AQ==" }] };
  },
}));
const client = {
  stageTempAttachment: async (name: string) => {
    uploads.push(name);
    await pending.promise;
    if (scenario === "failure") throw new Error("Upload failed");
    return { id: name, name, path: name };
  },
  readMediaTextPreview: async (path: string) => {
    if (path === "old") await pending.promise;
    if (scenario === "fallback" || scenario === "close") throw new Error("Unavailable");
    return { content: path, contentType: "text/plain", truncated: false };
  },
  readFilePreview: async (_agent: string, path: string) => {
    fallback.push(path);
    return { content: path, truncated: false };
  },
  getMediaUrl: () => "https://media.invalid",
  getAuthHeaders: () => ({}),
};
globalThis.fetch = async () => {
  await pending.promise;
  return new Response("data");
};
const { useChatAttachments } = await import("../src/hooks/useChatAttachments");
const mountedRef = { current: true };
let current: ReturnType<typeof useChatAttachments>;
function Capture({ threadId }: { threadId: string }) {
  current = useChatAttachments({
    threadId,
    client,
    agentId: "agent",
    mountedRef,
    strings: { chatFileTooLarge: "Too large" },
    t: noop,
    runWithPickerGuard: (fn) => fn(),
    showActionNotice: noop,
  });
  return null;
}
const render = (id: string) => act(async () => root.render(<Capture threadId={id} />));
const snapshot = () => ({
  name: current.attachFileName,
  text: current.attachTextBody,
  open: current.attachModalOpen,
  busy: current.stagingAttachment,
  error: current.attachError,
  files: current.attachments.map((item) => item.name),
  preview: current.previewFile?.content ?? null,
});
const edit = (name: string) =>
  act(async () => {
    if (!current.attachModalOpen) current.setAttachModalOpen(true);
    current.setAttachFileName(name);
    current.setAttachTextBody(name);
  });
let task: Promise<void> | undefined;
const start = (fn: () => Promise<void>) =>
  act(async () => {
    task = fn();
  });
const finish = () =>
  act(async () => {
    pending.resolve();
    await task;
  });
const result: Record<string, unknown> = {};
await render("A");
if (["draft", "edit", "stage", "failure", "duplicate"].includes(scenario)) {
  await edit("first");
  if (scenario !== "draft") {
    await start(() => {
      const first = current.handleStageTextAttachment();
      if (scenario === "duplicate") void current.handleStageTextAttachment();
      return first;
    });
  }
  if (scenario === "edit") await edit("newer");
  else if (scenario !== "duplicate") {
    await render("B");
    result.before = snapshot();
    await edit("second");
  }
  await finish();
  result.after = snapshot();
  await render("A");
  result.original = snapshot();
} else if (["close", "switch", "replace", "fallback"].includes(scenario)) {
  await start(() => current.handleOpenFilePreview("old", "old"));
  if (scenario === "close") await act(async () => current.closeFilePreview());
  if (scenario === "switch") await render("B");
  if (scenario === "replace") await act(async () => current.handleOpenFilePreview("new", "new"));
  await finish();
  result.after = snapshot();
} else if (["share", "share-switch"].includes(scenario)) {
  await start(() => current.handleDownloadOrShareFile({ name: "old", path: "old" }));
  if (scenario === "share-switch") await render("B");
  await finish();
} else if (scenario?.startsWith("web")) {
  const input = {
    files: [
      {
        name: "web",
        size: scenario === "web-large" ? 8_500_001 : 1,
        arrayBuffer: async () => {
          result.read = true;
          return new ArrayBuffer(1);
        },
      },
    ],
    click: noop,
  };
  Object.assign(globalThis, { document: { createElement: () => input } });
  await act(async () => current.handlePickDocument());
  if (scenario === "web") await render("B");
  pending.resolve();
  await act(async () => input.onchange());
  result.after = snapshot();
} else {
  await start(() =>
    scenario?.startsWith("photo") ? current.handlePickPhoto() : current.handlePickDocument(),
  );
  if (scenario === "host") {
    await act(async () => root.render(<Capture key="new-host" threadId="A" />));
  } else if (!scenario?.endsWith("-ok")) {
    await render("B");
    await render("A");
  }
  await finish();
  result.after = snapshot();
}
await act(async () => root.unmount());
console.log(JSON.stringify({ ...result, fallback, uploads, shares, removed }));
