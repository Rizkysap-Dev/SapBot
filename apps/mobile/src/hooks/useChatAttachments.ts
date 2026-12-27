import type { AttachmentRef } from "@sapbot/contracts";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { type MutableRefObject, useLayoutEffect, useRef, useState } from "react";
import { Platform, Share } from "react-native";
import type { SapBotMobileClient } from "../client";
import type { MobileTranslator, SapBotMobileStrings } from "../i18n";
import { bytesToBase64, type FilePreviewState, type WebHostGlobals } from "../utils/chatHelpers";
import { useThreadDraft } from "./useThreadDraft";

export function useChatAttachments({
  client,
  threadId,
  agentId,
  mountedRef,
  strings,
  t,
  runWithPickerGuard,
  showActionNotice,
}: {
  threadId: string | null;
  client: SapBotMobileClient | null;
  agentId: string;
  mountedRef: MutableRefObject<boolean>;
  strings: SapBotMobileStrings;
  t: MobileTranslator;
  runWithPickerGuard: <T>(fn: () => Promise<T>) => Promise<T>;
  showActionNotice: (msg: string) => void;
}) {
  const [attachments, setAttachments] = useThreadDraft<AttachmentRef[]>(threadId, []);
  const [note, setNote] = useThreadDraft(threadId, { name: "note.txt", body: "" });
  const [staging, setStaging] = useThreadDraft<true | null>(threadId, null);
  const [previewFile, setPreviewFile] = useState<FilePreviewState | null>(null);
  const [attachModalOpen, setOpen] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const inFlight = useRef(new Set<string | null>());
  const editor = useRef(0);
  const revision = useRef(0);
  const previewRequest = useRef(0);
  const download = useRef<AbortController | null>(null);

  const setAttachModalOpen = (open: boolean) => {
    editor.current++;
    setOpen(open);
  };
  const setAttachFileName = (name: string) => {
    revision.current++;
    setNote((prev) => ({ ...prev, name }));
  };
  const setAttachTextBody = (body: string) => {
    revision.current++;
    setNote((prev) => ({ ...prev, body }));
  };
  const closeFilePreview = () => {
    previewRequest.current++;
    download.current?.abort();
    setPreviewFile(null);
  };

  useLayoutEffect(() => {
    setOpen(false);
    setAttachError(null);
    setPreviewFile(null);
    return () => {
      editor.current++;
      previewRequest.current++;
      download.current?.abort();
    };
  }, [threadId, agentId, client]);

  async function stage(
    prepare: (current: () => boolean) => Promise<{ name: string; content: string; text?: boolean } | null>,
    fallbackError: string,
  ) {
    if (!client || inFlight.current.has(threadId)) return;
    const session = editor.current;
    const submittedRevision = revision.current;
    const current = () => mountedRef.current && session === editor.current;
    inFlight.current.add(threadId);
    setStaging(true);
    setAttachError(null);
    try {
      const file = await prepare(current);
      if (!file || !current()) return;
      const staged = await client.stageTempAttachment(file.name, file.content, !!file.text);
      if (!mountedRef.current) return;
      // The draft setters stay bound to the originating thread even if its sheet is no longer visible.
      setAttachments((prev) => [...prev, staged]);
      if (file.text) setNote((prev) => (prev === note ? { ...prev, body: "" } : prev));
      if (current() && revision.current === submittedRevision) setAttachModalOpen(false);
    } catch (err) {
      if (current()) setAttachError(err instanceof Error ? err.message : fallbackError);
    } finally {
      inFlight.current.delete(threadId);
      if (mountedRef.current) setStaging(null);
    }
  }

  const handleStageTextAttachment = async () => {
    const name = note.name.trim() || "note.txt";
    const content = note.body.trim();
    if (content) await stage(async () => ({ name, content, text: true }), strings.chatStageAttachFailed);
  };

  const handlePickPhoto = () =>
    stage(async (current) => {
      const picked = await runWithPickerGuard(async () => {
        if (Platform.OS !== "web") {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!current()) return null;
          if (!perm.granted) throw new Error(strings.chatPhotoPermRequired);
        }
        return ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          base64: true,
          quality: 0.85,
        });
      });
      if (!current() || !picked || picked.canceled || !picked.assets?.[0]) return null;
      const asset = picked.assets[0];
      const name = asset.fileName || `photo-${Date.now()}.jpg`;
      let content = asset.base64 ?? "";
      if (!content && asset.uri) {
        const buf = await new ExpoFile(asset.uri).arrayBuffer();
        if (!current()) return null;
        content = bytesToBase64(new Uint8Array(buf));
      }
      if (!content) throw new Error(strings.chatCannotReadImage);
      if (content.length > 11_500_000) throw new Error(strings.chatImageTooLarge);
      return { name, content };
    }, strings.chatAttachPhotoFailed);

  const handlePickDocument = async () => {
    if (!client || inFlight.current.has(threadId)) return;
    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (Platform.OS === "web" && webGlobals.document) {
      const session = editor.current;
      const input = webGlobals.document.createElement("input");
      input.type = "file";
      input.accept = "image/*,text/*,application/pdf,.md,.json,.ts,.js";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file || !mountedRef.current || session !== editor.current) return;
        await stage(async (current) => {
          if (typeof file.size === "number" && file.size > 8_500_000)
            throw new Error(strings.chatFileTooLarge);
          const buffer = await file.arrayBuffer();
          if (!current()) return null;
          if (buffer.byteLength > 8_500_000) throw new Error(strings.chatFileTooLarge);
          return { name: file.name, content: bytesToBase64(new Uint8Array(buffer)) };
        }, strings.chatUploadFileFailed);
      };
      input.click();
      return;
    }

    await stage(async (current) => {
      const result = await runWithPickerGuard(() =>
        DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
        }),
      );
      if (!current() || result.canceled || !result.assets?.[0]) return null;
      const asset = result.assets[0];
      if (typeof asset.size === "number" && asset.size > 8_500_000) throw new Error(strings.chatFileTooLarge);
      const buf = await new ExpoFile(asset.uri).arrayBuffer();
      if (!current()) return null;
      if (buf.byteLength > 8_500_000) throw new Error(strings.chatFileTooLarge);
      return { name: asset.name || `file-${Date.now()}`, content: bytesToBase64(new Uint8Array(buf)) };
    }, strings.chatAttachDocFailed);
  };

  const handleOpenFilePreview = async (name: string, filePath: string, fallbackPaths?: string[]) => {
    if (!client) return;
    const request = ++previewRequest.current;
    const current = () => mountedRef.current && request === previewRequest.current;
    download.current?.abort();
    setPreviewFile({
      name,
      path: filePath,
      content: "",
      truncated: false,
      loading: true,
      error: null,
    });
    const candidates = [filePath, ...(fallbackPaths ?? [])].filter(
      (p, idx, arr) => Boolean(p) && arr.indexOf(p) === idx,
    );
    try {
      let lastError: unknown = null;
      for (const candidatePath of candidates) {
        try {
          const res = await client.readMediaTextPreview(candidatePath);
          if (!current()) return;
          if (res.content || res.contentType.startsWith("text/")) {
            setPreviewFile({
              name,
              path: candidatePath,
              content: res.content || strings.chatEmptyTextFile,
              truncated: res.truncated,
              loading: false,
              error: null,
            });
            return;
          }
          if (res.contentType) {
            setPreviewFile({
              name,
              path: candidatePath,
              content: "",
              contentType: res.contentType,
              isBinary: true,
              downloading: false,
              truncated: false,
              loading: false,
              error: null,
            });
            return;
          }
        } catch (err) {
          if (!current()) return;
          lastError = err;
        }

        try {
          const preview = await client.readFilePreview(agentId, candidatePath);
          if (!current()) return;
          setPreviewFile({
            name,
            path: candidatePath,
            content: preview.content || strings.chatEmptyTextFile,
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

      throw lastError instanceof Error ? lastError : new Error(strings.chatPreviewLoadFailed);
    } catch (err) {
      if (!current()) return;
      setPreviewFile({
        name,
        path: filePath,
        content: "",
        truncated: false,
        loading: false,
        error: err instanceof Error ? err.message : strings.chatPreviewLoadFailed,
      });
    }
  };

  const handleDownloadOrShareFile = async (file: { name: string; path: string }) => {
    if (!client) return;
    download.current?.abort();
    const controller = new AbortController();
    download.current = controller;
    const current = () => mountedRef.current && !controller.signal.aborted;
    setPreviewFile((prev) => (prev ? { ...prev, downloading: true, error: null } : prev));
    try {
      const response = await fetch(client.getMediaUrl(file.path, { download: !/\.svg$/i.test(file.path) }), {
        method: "GET",
        signal: controller.signal,
        headers: client.getAuthHeaders(),
      });
      if (!current()) return;
      if (!response.ok) {
        throw new Error(t("chatDownloadHttpError", { status: response.status }));
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || `file-${Date.now()}`;
      if (Platform.OS === "web") {
        const blob = await response.blob();
        if (!current()) return;
        const webGlobals = globalThis as unknown as WebHostGlobals;
        const objectUrl = webGlobals.URL?.createObjectURL?.(blob);
        if (!objectUrl || !webGlobals.document) {
          throw new Error(strings.chatBrowserDownloadUnavailable);
        }
        const anchor = webGlobals.document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = safeName;
        webGlobals.document.body?.appendChild?.(anchor);
        anchor.click();
        anchor.remove?.();
        setTimeout(() => {
          webGlobals.URL?.revokeObjectURL?.(objectUrl);
        }, 2_000);
        showActionNotice(t("chatDownloadingFile", { name: file.name }));
        return;
      }

      const buf = await response.arrayBuffer();
      if (!current()) return;
      const cacheFile = new ExpoFile(Paths.cache, `${Date.now()}-${safeName}`);
      try {
        cacheFile.write(new Uint8Array(buf));
        const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || undefined;
        await runWithPickerGuard(async () => {
          const canNativeShare = await Sharing.isAvailableAsync().catch(() => false);
          if (!current()) return;
          if (canNativeShare) {
            await Sharing.shareAsync(cacheFile.uri, {
              mimeType: contentType,
              dialogTitle: file.name,
            });
            return;
          }
          await Share.share({
            url: cacheFile.uri,
            title: file.name,
          });
        });
      } finally {
        try {
          cacheFile.delete();
        } catch {
          // Ignore temp cache cleanup error
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : strings.chatDownloadFailed;
      if (current()) {
        setPreviewFile((prev) => (prev ? { ...prev, error: errMsg } : prev));
        showActionNotice(errMsg);
      }
    } finally {
      if (download.current === controller) download.current = null;
      if (current()) {
        setPreviewFile((prev) => (prev ? { ...prev, downloading: false } : prev));
      }
    }
  };

  return {
    attachments,
    setAttachments,
    previewFile,
    closeFilePreview,
    attachModalOpen,
    setAttachModalOpen,
    attachFileName: note.name,
    setAttachFileName,
    attachTextBody: note.body,
    setAttachTextBody,
    attachError,
    setAttachError,
    stagingAttachment: Boolean(staging),
    handleStageTextAttachment,
    handlePickPhoto,
    handlePickDocument,
    handleOpenFilePreview,
    handleDownloadOrShareFile,
  };
}
