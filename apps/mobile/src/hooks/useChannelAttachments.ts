import type { AttachmentRef } from "@sapbot/contracts";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile } from "expo-file-system";
import { type MutableRefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { SapBotMobileClient } from "../client";
import type { SapBotMobileStrings } from "../i18n";
import { bytesToBase64, type WebHostGlobals } from "../utils/chatHelpers";

const BLOCKED_CHANNEL_MOBILE_EXTS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
  ".hta",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".js",
  ".mjs",
  ".cjs",
  ".vbs",
  ".py",
  ".rb",
  ".pl",
  ".php",
  ".app",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
]);

const MAX_CHANNEL_ATTACHMENT_BYTES = 9_000_000;

export function hasBlockedChannelMobileExt(fileName: string): boolean {
  const clean = fileName.trim().replace(/[. ]+$/, "");
  const dot = clean.lastIndexOf(".");
  if (dot <= 0) return false;
  return BLOCKED_CHANNEL_MOBILE_EXTS.has(clean.slice(dot).toLowerCase());
}

export function useChannelAttachments({
  client,
  activeChannelId,
  mountedRef,
  language,
  strings,
  runWithPickerGuard,
  onStatusMessage,
}: {
  client: SapBotMobileClient | null;
  activeChannelId: string | null;
  mountedRef: MutableRefObject<boolean>;
  language: "en" | "id";
  strings: SapBotMobileStrings;
  runWithPickerGuard?: <T>(fn: () => Promise<T>) => Promise<T>;
  onStatusMessage: (msg: string) => void;
}) {
  const [channelAttachments, setChannelAttachments] = useState<Record<string, AttachmentRef[]>>({});
  const [stagingChannelId, setStagingChannelId] = useState<string | null>(null);

  const clientRef = useRef(client);
  clientRef.current = client;
  const activeChannelIdRef = useRef(activeChannelId);
  activeChannelIdRef.current = activeChannelId;
  const attachmentsRef = useRef(channelAttachments);
  attachmentsRef.current = channelAttachments;
  const onStatusMessageRef = useRef(onStatusMessage);
  onStatusMessageRef.current = onStatusMessage;
  const inFlightRef = useRef(new Set<string>());
  const pickerSessionRef = useRef(0);

  useLayoutEffect(() => {
    inFlightRef.current.clear();
    setChannelAttachments({});
    setStagingChannelId(null);
  }, [client]);

  useLayoutEffect(() => {
    return () => {
      pickerSessionRef.current += 1;
    };
  }, [activeChannelId, client]);

  const handlePickChannelAttachment = useCallback(
    async (channelId: string) => {
      const activeClient = clientRef.current;
      if (!activeClient || inFlightRef.current.has(channelId)) return;
      if (activeChannelIdRef.current !== null && activeChannelIdRef.current !== channelId) return;

      const existing = attachmentsRef.current[channelId] ?? [];
      if (existing.length >= 10) {
        onStatusMessageRef.current(
          language === "id" ? "Maksimal 10 lampiran per pesan." : "Max 10 attachments per message.",
        );
        return;
      }

      const session = ++pickerSessionRef.current;
      const isPickerCurrent = () =>
        mountedRef.current &&
        pickerSessionRef.current === session &&
        clientRef.current === activeClient &&
        (activeChannelIdRef.current === null || activeChannelIdRef.current === channelId);
      const isHostCurrent = () => mountedRef.current && clientRef.current === activeClient;

      const rejectIfBlockedOrOversized = (fileName: string, sizeBytes?: number): boolean => {
        if (hasBlockedChannelMobileExt(fileName)) {
          if (isPickerCurrent()) {
            onStatusMessageRef.current(
              language === "id"
                ? `Berkas "${fileName}" ditolak karena tipe file aktif/skrip diblokir.`
                : `"${fileName}" was rejected: active/script file types are blocked.`,
            );
          }
          return true;
        }
        if (typeof sizeBytes === "number" && sizeBytes > MAX_CHANNEL_ATTACHMENT_BYTES) {
          if (isPickerCurrent()) {
            onStatusMessageRef.current(strings.chatFileTooLarge);
          }
          return true;
        }
        return false;
      };

      const stageBytes = async (fileName: string, buffer: ArrayBuffer) => {
        if (rejectIfBlockedOrOversized(fileName, buffer.byteLength)) return;
        if (buffer.byteLength === 0) {
          if (isPickerCurrent()) {
            onStatusMessageRef.current(
              language === "id" ? "Berkas kosong tidak dapat dilampirkan." : "Empty file cannot be attached.",
            );
          }
          return;
        }
        if (!isPickerCurrent()) return;
        const b64 = bytesToBase64(new Uint8Array(buffer));
        const staged = await activeClient.stageTempAttachment(fileName, b64, false);
        if (!isHostCurrent()) return;
        setChannelAttachments((prev) => ({
          ...prev,
          [channelId]: [...(prev[channelId] ?? []), staged],
        }));
      };

      const webGlobals = globalThis as unknown as WebHostGlobals;
      if (Platform.OS === "web" && webGlobals.document) {
        const input = webGlobals.document.createElement("input");
        input.type = "file";
        input.accept = "image/*,text/*,application/pdf,.md,.json,.csv,.txt";
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file || !isPickerCurrent() || inFlightRef.current.has(channelId)) return;
          if (rejectIfBlockedOrOversized(file.name, file.size)) return;
          inFlightRef.current.add(channelId);
          setStagingChannelId(channelId);
          try {
            const buffer = await file.arrayBuffer();
            if (!isPickerCurrent()) return;
            await stageBytes(file.name, buffer);
          } catch (err) {
            if (isPickerCurrent()) {
              onStatusMessageRef.current(err instanceof Error ? err.message : strings.chatUploadFileFailed);
            }
          } finally {
            inFlightRef.current.delete(channelId);
            if (isHostCurrent()) {
              setStagingChannelId((curr) => (curr === channelId ? null : curr));
            }
          }
        };
        input.click();
        return;
      }

      inFlightRef.current.add(channelId);
      setStagingChannelId(channelId);
      try {
        const pick = () =>
          DocumentPicker.getDocumentAsync({
            copyToCacheDirectory: true,
            multiple: false,
          });
        const result = await (runWithPickerGuard ? runWithPickerGuard(pick) : pick());
        if (!isPickerCurrent() || result.canceled || !result.assets?.[0]) return;
        const asset = result.assets[0];
        const fileName = asset.name || `file-${Date.now()}`;
        if (rejectIfBlockedOrOversized(fileName, asset.size)) return;
        const buf = await new ExpoFile(asset.uri).arrayBuffer();
        if (!isPickerCurrent()) return;
        await stageBytes(fileName, buf);
      } catch (err) {
        if (isPickerCurrent()) {
          onStatusMessageRef.current(err instanceof Error ? err.message : strings.chatAttachDocFailed);
        }
      } finally {
        inFlightRef.current.delete(channelId);
        if (isHostCurrent()) {
          setStagingChannelId((curr) => (curr === channelId ? null : curr));
        }
      }
    },
    [
      language,
      mountedRef,
      runWithPickerGuard,
      strings.chatAttachDocFailed,
      strings.chatFileTooLarge,
      strings.chatUploadFileFailed,
    ],
  );

  const handleRemoveChannelAttachment = useCallback((channelId: string, attachmentId: string) => {
    setChannelAttachments((prev) => ({
      ...prev,
      [channelId]: (prev[channelId] ?? []).filter((att) => att.id !== attachmentId),
    }));
  }, []);

  const clearSentChannelAttachments = useCallback((channelId: string, sentPaths: string[]) => {
    setChannelAttachments((prev) => ({
      ...prev,
      [channelId]: (prev[channelId] ?? []).filter((att) => !sentPaths.includes(att.path)),
    }));
  }, []);

  const resetChannelAttachments = useCallback(() => {
    pickerSessionRef.current += 1;
    inFlightRef.current.clear();
    setChannelAttachments({});
    setStagingChannelId(null);
  }, []);

  return {
    channelAttachments,
    stagingChannelId,
    handlePickChannelAttachment,
    handleRemoveChannelAttachment,
    clearSentChannelAttachments,
    resetChannelAttachments,
  };
}
