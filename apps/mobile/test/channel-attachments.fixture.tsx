// Isolate Expo mocks from the other Mobile tests.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({
  nodeType: 1,
  tagName: "DIV",
  ownerDocument,
  addEventListener: noop,
} as unknown as Element);

const isWeb = scenario.startsWith("pick-web");
const platform = { OS: isWeb ? "web" : "ios" };

const pending = Promise.withResolvers<void>();
const uploads: Array<{ host: string; name: string }> = [];
const shares: string[] = [];
const fallbacks: string[] = [];
const notices: string[] = [];
let reads = 0;
let pickerCalls = 0;
let pickerGuardCalls = 0;
let removed = 0;
let fetchAborted = false;

mock.module("react-native", () => ({
  Platform: platform,
  Alert: {},
  Share: {
    share: async () => {},
  },
}));

mock.module("expo-clipboard", () => ({
  setStringAsync: async () => true,
}));

mock.module("expo-sharing", () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => {
    shares.push(uri);
  },
}));

mock.module("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    constructor(a: string, b?: string) {
      this.uri = b ? `${a}/${b}` : a;
    }
    write = noop;
    delete = () => {
      removed += 1;
    };
    arrayBuffer = async () => {
      reads += 1;
      return new Uint8Array([1, 2, 3]).buffer;
    };
  },
}));

mock.module("expo-document-picker", () => ({
  getDocumentAsync: async () => {
    pickerCalls += 1;
    if (
      scenario === "pick-native-switch" ||
      scenario === "pick-native-host-switch" ||
      scenario === "pick-native-duplicate"
    ) {
      await pending.promise;
    }
    const name = scenario === "pick-native-blocked-ext" ? "script.sh" : "spec.pdf";
    return { canceled: false, assets: [{ name, uri: `file:///tmp/${name}`, size: 128 }] };
  },
}));

globalThis.fetch = (async (_url: string, init?: { signal?: AbortSignal }) => {
  init?.signal?.addEventListener("abort", () => {
    fetchAborted = true;
  });
  if (scenario === "share-close" || scenario === "share-switch") {
    await pending.promise;
  }
  return new Response("binary-data", { headers: { "content-type": "application/pdf" } });
}) as unknown as typeof fetch;

function makeClient(host: string) {
  return {
    stageTempAttachment: async (name: string) => {
      uploads.push({ host, name });
      if (scenario === "pick-native-error-host-switch") {
        await pending.promise;
        throw new Error(`Upload failed on ${host}`);
      }
      return { id: `${host}-${name}`, name, path: `/tmp/${name}`, mimeType: "application/pdf", sizeBytes: 3 };
    },
    readMediaTextPreview: async (path: string) => {
      if (path === "old") await pending.promise;
      if (scenario === "preview-close" || scenario === "preview-fallback-ok") {
        throw new Error("Unavailable");
      }
      return { content: `${host}:${path}`, contentType: "text/plain", truncated: false };
    },
    readFilePreview: async (_agentId: string, path: string) => {
      fallbacks.push(path);
      return { content: `fallback:${path}`, truncated: false };
    },
    getMediaUrl: () => "https://media.invalid/file.pdf",
    getAuthHeaders: () => ({}),
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");

const { useChannelAttachments } = await import("../src/hooks/useChannelAttachments");
const { useChannelFilePreview } = await import("../src/hooks/useChannelFilePreview");

const mountedRef = { current: true };
let attachApi!: ReturnType<typeof useChannelAttachments>;
let previewApi!: ReturnType<typeof useChannelFilePreview>;

const strings = {
  chatFileTooLarge: "Too large",
  chatUploadFileFailed: "Upload failed",
  chatAttachDocFailed: "Attach failed",
  chatEmptyTextFile: "(empty)",
  chatPreviewLoadFailed: "Preview failed",
} as never;

const runWithPickerGuard = async <T,>(fn: () => Promise<T>): Promise<T> => {
  pickerGuardCalls += 1;
  return fn();
};

function Capture({
  channelId,
  client,
}: {
  channelId: string | null;
  client: ReturnType<typeof makeClient> | null;
}) {
  attachApi = useChannelAttachments({
    client: client as never,
    activeChannelId: channelId,
    mountedRef,
    language: "en",
    strings,
    runWithPickerGuard,
    onStatusMessage: (msg: string) => notices.push(`${channelId}:${msg}`),
  });
  previewApi = useChannelFilePreview({
    client: client as never,
    channelId,
    agents: [{ id: "agent-1" } as never],
    mountedRef,
    strings,
    runWithPickerGuard,
  });
  return null;
}

const render = (channelId: string | null, client: ReturnType<typeof makeClient> | null = clientA) =>
  act(async () => {
    root.render(<Capture channelId={channelId} client={client} />);
  });

const snapshot = () => ({
  attachments: Object.fromEntries(
    Object.entries(attachApi.channelAttachments).map(([k, list]) => [k, list.map((item) => item.name)]),
  ),
  staging: attachApi.stagingChannelId,
  preview: previewApi.previewFile ? previewApi.previewFile.content || previewApi.previewFile.error : null,
  previewOpen: Boolean(previewApi.previewFile),
});

const result: Record<string, unknown> = {};
await render("ch-A", clientA);

if (scenario === "pick-native-switch") {
  let task!: Promise<void>;
  await act(async () => {
    task = attachApi.handlePickChannelAttachment("ch-A");
  });
  await render("ch-B", clientA);
  await act(async () => {
    pending.resolve();
    await task;
  });
  result.after = snapshot();
} else if (scenario === "pick-native-host-switch") {
  let task!: Promise<void>;
  await act(async () => {
    task = attachApi.handlePickChannelAttachment("ch-A");
  });
  await render("ch-A", clientB);
  await act(async () => {
    pending.resolve();
    await task;
  });
  result.after = snapshot();
} else if (scenario === "pick-native-picker-guard" || scenario === "pick-native-ok") {
  await act(async () => {
    await attachApi.handlePickChannelAttachment("ch-A");
  });
  result.after = snapshot();
} else if (scenario === "pick-native-blocked-ext") {
  await act(async () => {
    await attachApi.handlePickChannelAttachment("ch-A");
  });
  result.after = snapshot();
} else if (scenario === "pick-native-duplicate") {
  let t1!: Promise<void>;
  let t2!: Promise<void>;
  await act(async () => {
    t1 = attachApi.handlePickChannelAttachment("ch-A");
    t2 = attachApi.handlePickChannelAttachment("ch-A");
  });
  await act(async () => {
    pending.resolve();
    await Promise.all([t1, t2]);
  });
  result.after = snapshot();
} else if (scenario === "pick-native-error-host-switch") {
  let task!: Promise<void>;
  await act(async () => {
    task = attachApi.handlePickChannelAttachment("ch-A");
  });
  await render("ch-A", clientB);
  await act(async () => {
    pending.resolve();
    await task;
  });
  result.after = snapshot();
} else if (scenario.startsWith("pick-web")) {
  const fileName = scenario === "pick-web-blocked-ext" ? "payload.html" : "notes.md";
  const fileSize = scenario === "pick-web-large" ? 9_000_001 : 12;
  const input = {
    files: [
      {
        name: fileName,
        size: fileSize,
        arrayBuffer: async () => {
          reads += 1;
          return new Uint8Array([4, 5, 6]).buffer;
        },
      },
    ],
    onchange: null as null | (() => Promise<void>),
    click: noop,
  };
  Object.assign(globalThis, { document: { createElement: () => input } });
  await act(async () => {
    await attachApi.handlePickChannelAttachment("ch-A");
  });
  if (scenario === "pick-web-switch") {
    await render("ch-B", clientA);
  }
  await act(async () => {
    await input.onchange?.();
  });
  result.after = snapshot();
} else if (
  scenario === "preview-close" ||
  scenario === "preview-switch" ||
  scenario === "preview-host-switch" ||
  scenario === "preview-replace" ||
  scenario === "preview-fallback-ok"
) {
  const att = (name: string) => ({ id: name, name, path: name, mimeType: "text/plain", sizeBytes: 10 });
  let task!: Promise<void>;
  await act(async () => {
    task = previewApi.handleOpenChannelFilePreview(att("old"));
  });
  if (scenario === "preview-close") {
    await act(async () => {
      previewApi.closeFilePreview();
    });
  } else if (scenario === "preview-switch") {
    await render("ch-B", clientA);
  } else if (scenario === "preview-host-switch") {
    await render("ch-A", clientB);
  } else if (scenario === "preview-replace") {
    await act(async () => {
      await previewApi.handleOpenChannelFilePreview(att("new"));
    });
  }
  await act(async () => {
    pending.resolve();
    await task;
  });
  result.after = snapshot();
} else if (scenario === "share-close" || scenario === "share-switch" || scenario === "share-ok") {
  let task!: Promise<void>;
  await act(async () => {
    task = previewApi.downloadOrShareChannelMedia({ name: "doc.pdf", path: "doc.pdf" });
  });
  if (scenario === "share-close") {
    await act(async () => {
      previewApi.closeFilePreview();
    });
  } else if (scenario === "share-switch") {
    await render("ch-B", clientA);
  }
  await act(async () => {
    pending.resolve();
    await task;
  });
  result.after = snapshot();
}

await act(async () => {
  root.unmount();
  mountedRef.current = false;
});

console.log(
  JSON.stringify({
    ...result,
    uploads,
    shares,
    fallbacks,
    notices,
    reads,
    pickerCalls,
    pickerGuardCalls,
    removed,
    fetchAborted,
  }),
);
