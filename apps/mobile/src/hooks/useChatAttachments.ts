import type { AttachmentRef } from "@sapbot/contracts";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { type MutableRefObject, useState } from "react";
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
  const [previewFile, setPreviewFile] = useState<FilePreviewState | null>(null);
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [attachFileName, setAttachFileName] = useState("note.txt");
  const [attachTextBody, setAttachTextBody] = useState("");
  const [attachError, setAttachError] = useState<string | null>(null);
  const [stagingAttachment, setStagingAttachment] = useState(false);

  const handleStageTextAttachment = async () => {
    if (!client) return;
    const name = attachFileName.trim() || "note.txt";
    const body = attachTextBody.trim();
    if (!body || stagingAttachment) return;
    setAttachError(null);
    setStagingAttachment(true);
    try {
      const staged = await client.stageTempAttachment(name, body, true);
      setAttachments((prev) => [...prev, staged]);
      setAttachTextBody("");
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatStageAttachFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handlePickPhoto = async () => {
    if (!client || stagingAttachment) return;
    setAttachError(null);
    setStagingAttachment(true);
    try {
      const result = await runWithPickerGuard(async () => {
        if (Platform.OS !== "web") {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted) {
            return { permissionDenied: true as const };
          }
        }
        const picked = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          base64: true,
          quality: 0.85,
        });
        return { permissionDenied: false as const, picked };
      });
      if (result.permissionDenied) {
        setAttachError(strings.chatPhotoPermRequired);
        return;
      }
      if (result.picked.canceled || !result.picked.assets?.[0]) return;
      const asset = result.picked.assets[0];
      const fileName = asset.fileName || `photo-${Date.now()}.jpg`;
      let base64 = asset.base64 ?? "";
      if (!base64 && asset.uri) {
        const buf = await new ExpoFile(asset.uri).arrayBuffer();
        base64 = bytesToBase64(new Uint8Array(buf));
      }
      if (!base64) {
        setAttachError(strings.chatCannotReadImage);
        return;
      }
      if (base64.length > 11_500_000) {
        setAttachError(strings.chatImageTooLarge);
        return;
      }
      const staged = await client.stageTempAttachment(fileName, base64, false);
      setAttachments((prev) => [...prev, staged]);
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatAttachPhotoFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handlePickDocument = async () => {
    if (!client || stagingAttachment) return;
    setAttachError(null);
    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (Platform.OS === "web" && webGlobals.document) {
      const input = webGlobals.document.createElement("input");
      input.type = "file";
      input.accept = "image/*,text/*,application/pdf,.md,.json,.ts,.js";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        setStagingAttachment(true);
        try {
          const buffer = await file.arrayBuffer();
          if (buffer.byteLength > 8_500_000) {
            setAttachError(strings.chatFileTooLarge);
            return;
          }
          const b64 = bytesToBase64(new Uint8Array(buffer));
          const staged = await client.stageTempAttachment(file.name, b64, false);
          setAttachments((prev) => [...prev, staged]);
          setAttachModalOpen(false);
        } catch (err) {
          setAttachError(err instanceof Error ? err.message : strings.chatUploadFileFailed);
        } finally {
          if (mountedRef.current) {
            setStagingAttachment(false);
          }
        }
      };
      input.click();
      return;
    }

    setStagingAttachment(true);
    try {
      const result = await runWithPickerGuard(() =>
        DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
        }),
      );
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (typeof asset.size === "number" && asset.size > 8_500_000) {
        setAttachError(strings.chatFileTooLarge);
        return;
      }
      const buf = await new ExpoFile(asset.uri).arrayBuffer();
      if (buf.byteLength > 8_500_000) {
        setAttachError(strings.chatFileTooLarge);
        return;
      }
      const b64 = bytesToBase64(new Uint8Array(buf));
      const staged = await client.stageTempAttachment(asset.name || `file-${Date.now()}`, b64, false);
      setAttachments((prev) => [...prev, staged]);
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatAttachDocFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handleOpenFilePreview = async (name: string, filePath: string, fallbackPaths?: string[]) => {
    if (!client) return;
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
          if (!mountedRef.current) return;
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
          lastError = err;
        }

        try {
          const preview = await client.readFilePreview(agentId, candidatePath);
          if (!mountedRef.current) return;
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
          if (!candidatePath.startsWith("/")) {
            lastError = previewErr;
          }
        }
      }

      throw lastError instanceof Error ? lastError : new Error(strings.chatPreviewLoadFailed);
    } catch (err) {
      if (!mountedRef.current) return;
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
    setPreviewFile((prev) => (prev ? { ...prev, downloading: true, error: null } : prev));
    try {
      const response = await fetch(client.getMediaUrl(file.path, { download: !/\.svg$/i.test(file.path) }), {
        method: "GET",
        headers: client.getAuthHeaders(),
      });
      if (!response.ok) {
        throw new Error(t("chatDownloadHttpError", { status: response.status }));
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || `file-${Date.now()}`;
      if (Platform.OS === "web") {
        const blob = await response.blob();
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
      const cacheFile = new ExpoFile(Paths.cache, `${Date.now()}-${safeName}`);
      cacheFile.write(new Uint8Array(buf));
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || undefined;
      try {
        await runWithPickerGuard(async () => {
          const canNativeShare = await Sharing.isAvailableAsync().catch(() => false);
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
      if (mountedRef.current) {
        setPreviewFile((prev) => (prev ? { ...prev, error: errMsg } : prev));
        showActionNotice(errMsg);
      }
    } finally {
      if (mountedRef.current) {
        setPreviewFile((prev) => (prev ? { ...prev, downloading: false } : prev));
      }
    }
  };

  return {
    attachments,
    setAttachments,
    previewFile,
    setPreviewFile,
    attachModalOpen,
    setAttachModalOpen,
    attachFileName,
    setAttachFileName,
    attachTextBody,
    setAttachTextBody,
    attachError,
    setAttachError,
    stagingAttachment,
    handleStageTextAttachment,
    handlePickPhoto,
    handlePickDocument,
    handleOpenFilePreview,
    handleDownloadOrShareFile,
  };
}
