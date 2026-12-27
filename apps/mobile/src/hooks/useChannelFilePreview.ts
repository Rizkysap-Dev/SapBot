import type { Agent, AttachmentRef, Channel } from "@sapbot/contracts";
import * as Sharing from "expo-sharing";
import { type MutableRefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Platform, Share } from "react-native";
import type { SapBotMobileClient } from "../client";
import type { SapBotMobileStrings } from "../i18n";
import { copyToClipboard } from "../utils/clipboard";

export interface ChannelPreviewFileState {
  name: string;
  path: string;
  content: string;
  contentType?: string;
  truncated: boolean;
  loading: boolean;
  isBinary?: boolean;
  error: string | null;
}

export function useChannelFilePreview({
  client,
  channelId,
  agents,
  mountedRef,
  strings,
  runWithPickerGuard,
}: {
  client: SapBotMobileClient | null;
  channelId: string | null;
  agents: Agent[];
  mountedRef: MutableRefObject<boolean>;
  strings: SapBotMobileStrings;
  runWithPickerGuard?: <T>(fn: () => Promise<T>) => Promise<T>;
}) {
  const [previewFile, setPreviewFile] = useState<ChannelPreviewFileState | null>(null);
  const [channelMdMode, setChannelMdMode] = useState<"preview" | "source">("preview");
  const [copiedPreviewText, setCopiedPreviewText] = useState(false);

  const clientRef = useRef(client);
  clientRef.current = client;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const previewRequestRef = useRef(0);
  const downloadRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const closeFilePreview = useCallback(() => {
    previewRequestRef.current += 1;
    downloadRef.current?.abort();
    clearCopyTimer();
    if (mountedRef.current) {
      setCopiedPreviewText(false);
      setPreviewFile(null);
    }
  }, [clearCopyTimer, mountedRef]);

  useLayoutEffect(() => {
    setPreviewFile(null);
    setCopiedPreviewText(false);
    return () => {
      previewRequestRef.current += 1;
      downloadRef.current?.abort();
      clearCopyTimer();
    };
  }, [channelId, client, clearCopyTimer]);

  const downloadOrShareChannelMedia = useCallback(
    async (file: { name: string; path: string }) => {
      const activeClient = clientRef.current;
      if (!activeClient) return;
      downloadRef.current?.abort();
      const controller = new AbortController();
      downloadRef.current = controller;
      const current = () =>
        mountedRef.current && !controller.signal.aborted && clientRef.current === activeClient;

      try {
        const url = activeClient.getMediaUrl(file.path, { download: !/\.svg$/i.test(file.path) });
        const res = await fetch(url, {
          method: "GET",
          signal: controller.signal,
          headers: activeClient.getAuthHeaders(),
        });
        if (!current() || !res.ok) return;
        if (Platform.OS === "web") {
          const blob = await res.blob();
          if (!current()) return;
          const webG = globalThis as unknown as {
            URL?: {
              createObjectURL?: (b: Blob) => string;
              revokeObjectURL?: (u: string) => void;
            };
            document?: {
              createElement: (tag: string) => {
                href: string;
                download: string;
                click: () => void;
                remove?: () => void;
              };
              body?: { appendChild?: (n: unknown) => void };
            };
          };
          const objUrl = webG.URL?.createObjectURL?.(blob);
          if (!objUrl || !webG.document) return;
          const a = webG.document.createElement("a");
          a.href = objUrl;
          a.download = file.name || "attachment";
          webG.document.body?.appendChild?.(a);
          a.click();
          a.remove?.();
          setTimeout(() => webG.URL?.revokeObjectURL?.(objUrl), 2_000);
          return;
        }
        const buf = await res.arrayBuffer();
        if (!current()) return;
        const { File: ExpoFile, Paths } = await import("expo-file-system");
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "attachment";
        const cacheFile = new ExpoFile(Paths.cache, `${Date.now()}-${safeName}`);
        const contentType = res.headers.get("content-type")?.split(";")[0]?.trim() || undefined;
        try {
          cacheFile.write(new Uint8Array(buf));
          const runShare = async () => {
            const canNativeShare = await Sharing.isAvailableAsync().catch(() => false);
            if (!current()) return;
            if (canNativeShare) {
              await Sharing.shareAsync(cacheFile.uri, {
                mimeType: contentType,
                dialogTitle: file.name,
              });
              return;
            }
            await Share.share({ url: cacheFile.uri, title: file.name });
          };
          await (runWithPickerGuard ? runWithPickerGuard(runShare) : runShare());
        } finally {
          try {
            cacheFile.delete();
          } catch {
            // Ignore temp cache cleanup error
          }
        }
      } catch {
        // Ignore user cancel, abort, or transient share failure
      } finally {
        if (downloadRef.current === controller) {
          downloadRef.current = null;
        }
      }
    },
    [mountedRef, runWithPickerGuard],
  );

  const handleOpenChannelFilePreview = useCallback(
    async (
      att: AttachmentRef,
      options?: { fallbackPaths?: string[]; preferredAgentId?: string; channel?: Channel },
    ) => {
      const activeClient = clientRef.current;
      if (!activeClient) return;
      const request = ++previewRequestRef.current;
      const current = () =>
        mountedRef.current && previewRequestRef.current === request && clientRef.current === activeClient;
      downloadRef.current?.abort();
      clearCopyTimer();
      setChannelMdMode("preview");
      setCopiedPreviewText(false);
      setPreviewFile({
        name: att.name,
        path: att.path,
        content: "",
        truncated: false,
        loading: true,
        error: null,
      });
      const candidates = [att.path, ...(options?.fallbackPaths ?? [])].filter(
        (p, idx, arr) => Boolean(p) && arr.indexOf(p) === idx,
      );
      const agentIdsToTry = [
        options?.preferredAgentId,
        options?.channel?.ownerAgentId ?? undefined,
        ...(options?.channel?.memberAgentIds ?? []),
        agentsRef.current[0]?.id,
      ].filter((id, idx, arr): id is string => Boolean(id) && arr.indexOf(id) === idx);

      try {
        let lastError: unknown = null;
        for (const candidatePath of candidates) {
          try {
            const res = await activeClient.readMediaTextPreview(candidatePath);
            if (!current()) return;
            if (res.content || res.contentType.startsWith("text/")) {
              setPreviewFile({
                name: att.name,
                path: candidatePath,
                content: res.content || strings.chatEmptyTextFile,
                contentType: res.contentType,
                truncated: res.truncated,
                loading: false,
                error: null,
              });
              return;
            }
            if (res.contentType) {
              setPreviewFile({
                name: att.name,
                path: candidatePath,
                content: "",
                contentType: res.contentType || att.mimeType,
                truncated: false,
                loading: false,
                isBinary: true,
                error: null,
              });
              return;
            }
          } catch (err) {
            if (!current()) return;
            lastError = err;
          }

          for (const targetAgentId of agentIdsToTry) {
            try {
              const preview = await activeClient.readFilePreview(targetAgentId, candidatePath);
              if (!current()) return;
              setPreviewFile({
                name: att.name,
                path: candidatePath,
                content: preview.content || strings.chatEmptyTextFile,
                contentType: att.mimeType,
                truncated: preview.truncated,
                loading: false,
                error: null,
              });
              return;
            } catch (previewErr) {
              if (!current()) return;
              if (!candidatePath.startsWith("/")) {
                lastError = previewErr;
              }
            }
          }
        }
        throw lastError instanceof Error ? lastError : new Error(strings.chatPreviewLoadFailed);
      } catch (err) {
        if (!current()) return;
        setPreviewFile({
          name: att.name,
          path: att.path,
          content: "",
          truncated: false,
          loading: false,
          error: err instanceof Error ? err.message : strings.chatPreviewLoadFailed,
        });
      }
    },
    [clearCopyTimer, mountedRef, strings.chatEmptyTextFile, strings.chatPreviewLoadFailed],
  );

  const handleCopyPreviewText = useCallback(async () => {
    if (!previewFile?.content) return;
    const ok = await copyToClipboard(previewFile.content);
    if (ok && mountedRef.current) {
      setCopiedPreviewText(true);
      clearCopyTimer();
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopiedPreviewText(false);
      }, 1600);
    }
  }, [clearCopyTimer, mountedRef, previewFile?.content]);

  return {
    previewFile,
    closeFilePreview,
    channelMdMode,
    setChannelMdMode,
    copiedPreviewText,
    handleOpenChannelFilePreview,
    downloadOrShareChannelMedia,
    handleCopyPreviewText,
  };
}
