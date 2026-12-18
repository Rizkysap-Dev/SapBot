import type { Agent, MessageSearchHit } from "@sapbot/contracts";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import {
  type FilePreviewState,
  isMarkdownFile,
  isPdfAttachment,
  isVideoAttachment,
} from "../../utils/chatHelpers";
import { copyToClipboard } from "../../utils/clipboard";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileMarkdown } from "../MobileMarkdown";
import { MobilePdfAttachmentCard } from "./MobilePdfAttachmentCard";
import { MobileVideoAttachmentCard } from "./MobileVideoAttachmentCard";

export function SearchMessagesModal({
  visible,
  searchQuery,
  searchHits,
  searchError,
  searchingMessages,
  agent,
  windowHeight,
  palette,
  strings,
  styles,
  onClose,
  onChangeQuery,
  onSearch,
  onJumpToHit,
}: {
  visible: boolean;
  searchQuery: string;
  searchHits: MessageSearchHit[];
  searchError: string | null;
  searchingMessages: boolean;
  agent: Agent | null;
  windowHeight: number;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onClose: () => void;
  onChangeQuery: (q: string) => void;
  onSearch: () => void;
  onJumpToHit: (hit: MessageSearchHit) => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      scrollable={false}
      header={
        <>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatSearchModalTitle}</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <TextInput
              value={searchQuery}
              onChangeText={onChangeQuery}
              onSubmitEditing={onSearch}
              placeholder={strings.chatSearchPlaceholder}
              placeholderTextColor={palette.textSubtle}
              style={[styles.modalInput, { flex: 1 }]}
            />
            <Pressable
              disabled={searchingMessages}
              onPress={onSearch}
              style={[styles.mchPill, { paddingVertical: 9 }, searchingMessages && styles.disabled]}
            >
              <Text style={styles.mchPillText}>{searchingMessages ? "..." : strings.chatSearchBtn}</Text>
            </Pressable>
          </View>
        </>
      }
    >
      <ScrollView
        style={{ maxHeight: Math.min(340, Math.round(windowHeight * 0.45)), flexShrink: 1 }}
        contentContainerStyle={{ gap: 8, paddingTop: 6 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {searchError ? (
          <Text style={styles.errorLine}>{searchError}</Text>
        ) : searchHits.length === 0 ? (
          <Text style={styles.providerMeta}>
            {searchQuery.trim() && !searchingMessages
              ? strings.chatSearchEmptyNoMatch
              : strings.chatSearchEmptyPrompt}
          </Text>
        ) : (
          searchHits.map((hit) => (
            <Pressable key={hit.messageId} onPress={() => onJumpToHit(hit)} style={styles.searchHitCard}>
              <Text style={styles.searchHitMeta} numberOfLines={1}>
                {hit.threadTitle} ·{" "}
                {hit.role === "user" ? strings.chatYouLabel : (agent?.name ?? strings.chatAgentFallback)}
              </Text>
              <Text style={styles.searchHitSnippet} numberOfLines={3}>
                {hit.snippet.replace(/<\/?mark>/gi, "")}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    </KeyboardSheetModal>
  );
}

export function FilePreviewModal({
  previewFile,
  windowHeight,
  palette,
  strings,
  styles,
  t,
  resolveMediaUrl,
  authHeaders,
  onOpenLightbox,
  onOpenWorkspaceFile,
  onClose,
  onDownloadOrShare,
}: {
  previewFile: FilePreviewState | null;
  windowHeight: number;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: (key: "chatBinaryFileType", params: { type: string }) => string;
  resolveMediaUrl?: (relativePath: string) => string;
  authHeaders?: Record<string, string>;
  onOpenLightbox?: (uri: string) => void;
  onOpenWorkspaceFile?: (relativePath: string, label: string, fallbackPaths?: string[]) => void;
  onClose: () => void;
  onDownloadOrShare: (file: { name: string; path: string }) => void;
}) {
  const [mdViewMode, setMdViewMode] = useState<"preview" | "source">("preview");
  const [copiedContent, setCopiedContent] = useState(false);
  useEffect(() => {
    setMdViewMode("preview");
    setCopiedContent(false);
  }, [previewFile?.path]);

  const isMarkdown = isMarkdownFile(previewFile?.name, previewFile?.contentType, previewFile?.path);
  const isVideo = isVideoAttachment(previewFile?.name, previewFile?.contentType);
  const isPdf = isPdfAttachment(previewFile?.name, previewFile?.contentType, previewFile?.path);
  const readerHeight = Math.max(320, Math.round(windowHeight * 0.86));

  return (
    <KeyboardSheetModal
      visible={previewFile !== null}
      onClose={onClose}
      scrollable={false}
      sheetStyle={{ height: readerHeight }}
      contentContainerStyle={{ flex: 1, gap: 10 }}
      header={
        <View style={styles.modalHeader}>
          <Text style={[styles.modalTitle, { flex: 1 }]} numberOfLines={1}>
            {previewFile?.name ?? strings.chatFilePreviewDefaultTitle}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {!previewFile?.loading &&
            !previewFile?.error &&
            !previewFile?.isBinary &&
            previewFile?.content ? (
              <Pressable
                onPress={() => {
                  void copyToClipboard(previewFile.content).then((ok) => {
                    if (ok) {
                      setCopiedContent(true);
                      setTimeout(() => setCopiedContent(false), 1600);
                    }
                  });
                }}
                hitSlop={8}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>
                  {copiedContent ? strings.copiedCode : strings.copyCode}
                </Text>
              </Pressable>
            ) : null}
            {isMarkdown && !previewFile?.loading && !previewFile?.error && !previewFile?.isBinary ? (
              <Pressable
                onPress={() => setMdViewMode((m) => (m === "preview" ? "source" : "preview"))}
                hitSlop={8}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>
                  {mdViewMode === "preview" ? strings.chatMarkdownViewRaw : strings.chatMarkdownViewRendered}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        </View>
      }
    >
      {previewFile?.loading ? (
        <View style={{ paddingVertical: 20, alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={palette.accent} />
          <Text style={styles.providerMeta}>{strings.chatLoadingFileContent}</Text>
        </View>
      ) : previewFile?.isBinary ? (
        <View style={{ gap: 10 }}>
          {isVideo && resolveMediaUrl ? (
            <MobileVideoAttachmentCard
              uri={resolveMediaUrl(previewFile.path)}
              name={previewFile.name}
              headers={authHeaders ?? {}}
              downloading={previewFile.downloading}
              onOpenVideo={() => onDownloadOrShare(previewFile)}
            />
          ) : isPdf && resolveMediaUrl ? (
            <MobilePdfAttachmentCard
              uri={resolveMediaUrl(previewFile.path)}
              name={previewFile.name}
              headers={authHeaders ?? {}}
              height={Math.min(380, Math.round(windowHeight * 0.5))}
              downloading={previewFile.downloading}
              onDownloadOrShare={() => onDownloadOrShare(previewFile)}
            />
          ) : (
            <View style={styles.htmlPreviewCard}>
              <Text style={styles.htmlPreviewTitle}>{strings.chatBinaryFileTitle}</Text>
              <Text style={styles.providerMeta}>
                {t("chatBinaryFileType", {
                  type: previewFile.contentType || "application/octet-stream",
                })}
              </Text>
              <Text style={styles.providerMeta}>{strings.chatBinaryFileDesc}</Text>
            </View>
          )}
          {previewFile.error ? <Text style={styles.errorLine}>{previewFile.error}</Text> : null}
          {!(isVideo || isPdf) || !resolveMediaUrl ? (
            <Pressable
              disabled={previewFile.downloading}
              onPress={() => onDownloadOrShare(previewFile)}
              style={[styles.modalPrimaryBtn, previewFile.downloading && styles.disabled]}
            >
              <Text style={styles.sendBtnText}>
                {previewFile.downloading
                  ? strings.chatDownloadingBtn
                  : Platform.OS === "web"
                    ? strings.chatDownloadBtn
                    : strings.chatDownloadShareBtn}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : previewFile?.error ? (
        <Text style={styles.errorLine}>{previewFile.error}</Text>
      ) : (
        <View style={{ flex: 1, gap: 8 }}>
          {previewFile?.truncated ? (
            <Text style={styles.providerMeta}>{strings.chatTruncatedNotice}</Text>
          ) : null}
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 16 }}
            keyboardShouldPersistTaps="handled"
          >
            {isMarkdown && mdViewMode === "preview" ? (
              <MobileMarkdown
                content={previewFile?.content ?? ""}
                tone="default"
                resolveMediaUrl={resolveMediaUrl}
                authHeaders={authHeaders}
                onOpenLightbox={onOpenLightbox}
                onOpenWorkspaceFile={onOpenWorkspaceFile}
              />
            ) : (
              <Text style={styles.inspectorCodeBlock} selectable>
                {previewFile?.content ?? ""}
              </Text>
            )}
          </ScrollView>
        </View>
      )}
    </KeyboardSheetModal>
  );
}
