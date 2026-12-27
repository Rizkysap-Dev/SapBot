import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { readMobileLanguage, writeMobileLanguage } from "./storage";

export type AppLanguage = "id" | "en";

export interface SapBotMobileStrings {
  // Common
  back: string;
  cancel: string;
  close: string;
  save: string;
  deleteText: string;
  refresh: string;
  retry: string;
  done: string;
  open: string;
  send: string;
  useAction: string;
  copy: string;
  copied: string;
  active: string;
  inactive: string;
  loading: string;
  connecting: string;
  connected: string;
  disconnected: string;
  saving: string;

  // Screen titles & Deep-link pairing modal
  screenPairTitle: string;
  screenHubTitle: string;
  screenChatTitle: string;
  screenRemoteDesktopTitle: string;
  screenSettingsTitle: string;
  openPairingLinkBadge: string;
  qrPairingDetectedBadge: string;
  connectToHostTitle: string;
  deepLinkHostWarning: string;
  qrHostWarning: string;
  hostNameLabel: string;
  endpointUrlLabel: string;
  cannotReachHost: string;
  confirmLink: string;

  // Shell & Dock
  dockHub: string;
  dockChat: string;
  dockChannels: string;
  dockScreen: string;
  dockVpsScreen: string;
  dockMacScreen: string;
  dockSettings: string;
  hostNotPaired: string;
  hostVpsOnline: string;
  hostMacOnline: string;
  hostConnecting: string;
  hostDisconnected: string;
  pendingApprovalA11y: string;
  pendingApprovalBanner: string;

  // Markdown
  copyCode: string;
  copiedCode: string;
  streamingCode: string;
  codeBlockDefaultLang: string;

  // Interactions
  failedSubmitResponse: string;
  terminalPermissionPending: string;
  deny: string;
  allow: string;
  always: string;
  confirmationRequired: string;
  apiKeyRequestBadge: string;
  envLabel: string;
  pasteKeyPlaceholder: string;
  agentQuestionBadge: string;
  typeAnswerPlaceholder: string;
  skip: string;
  pickOrTypeAnswerError: string;
  submit: string;
  inputFormBadge: string;
  yes: string;
  no: string;
  fieldRequiredError: string;
  connectServiceBadge: string;
  saveAndConnect: string;
  waitingBrowserLogin: string;
  signInBrowserOAuth: string;
  orEnterTokenManually: string;
  hideManualToken: string;
  bearerTokenLabel: string;
  saveToken: string;
  editOAuthAppConfig: string;
  hideOAuthConfig: string;
  pasteCallbackPrompt: string;
  completeOAuthBtn: string;
  enterClientIdFirst: string;
  saveAndSignIn: string;

  // App PIN Lock Gate
  pinLockedPill: string;
  pinSecurityBadge: string;
  enterAppPinTitle: string;
  pinGateSubtitle: string;
  reloadKeychain: string;
  pinRangePlaceholder: string;
  checking: string;
  unlock: string;
  resetting: string;
  resetUnpairBtn: string;
  forgotPinHelp: string;
  resetPairingAlertTitle: string;
  resetPairingAlertMessage: string;
  resetUnpairConfirm: string;
  resetPinFailed: string;
  pinReadKeychainFailed: string;
  pinReadKeychainShortFailed: string;
  pinCorruptError: string;
  pinInvalidFormatError: string;
  pinLengthError: string;
  pinLockedError: string;
  pinEmptyError: string;
  pinWrongLockedError: string;
  pinWrongError: string;

  // Voice HUD
  voiceTriggerA11y: string;
  voiceToolChecking: string;
  voiceToolDelegating: string;
  voiceToolCallingMcp: string;
  voiceToolSearchingWeb: string;
  voiceToolRunning: string;
  voiceDefaultThinker: string;
  voiceTtsUnavailable: string;
  voiceNoAgentReady: string;
  voiceSendFailed: string;
  voiceEmptyRecording: string;
  voiceEmptyRecordingRetry: string;
  voiceTranscribeFailed: string;
  voiceNoSpeechDetected: string;
  voiceNoSpeechRetry: string;
  voiceMicPermissionRequired: string;
  voiceMicStartFailed: string;
  voiceWebHttpsRequired: string;
  voiceMicDenied: string;
  voiceStatusListening: string;
  voiceStatusTranscribing: string;
  voiceStatusThinking: string;
  voiceStatusSpeaking: string;
  voiceStatusStandby: string;
  voiceStatusIdle: string;
  voiceModeSuffix: string;
  voiceTitleFallback: string;
  voiceStandbyOn: string;
  voiceStandby: string;
  voiceToggleStandbyA11y: string;
  voiceTypeTextA11y: string;
  voiceCloseModeA11y: string;
  voiceOpenFullChat: string;
  voiceHintResearch: string;
  voiceHintServerVps: string;
  voiceHintServerMac: string;
  voiceQuickInputPlaceholder: string;
  voiceSendTextA11y: string;
  voiceMute: string;
  voiceStopSpeechA11y: string;
  voiceTurnOffStandbyA11y: string;
  voiceFinishSpeakA11y: string;
  voiceStartSpeakA11y: string;
  voiceCloseScreenA11y: string;
  voiceProcess: string;
  voiceSpeak: string;
  voiceWakeCommandPrompt: string;

  // Pairing Screen (index.tsx)
  pairReadyPill: string;
  pairAddHostTitle: string;
  pairConnectTitle: string;
  pairSubtitle: string;
  pairTabAccount: string;
  pairTabQr: string;
  pairAdditionalSettingsShow: string;
  pairAdditionalSettingsHide: string;
  pairPendingTitle: string;
  pairPendingBody: string;
  pairServerUrlLabel: string;
  pairCheckingServer: string;
  pairCheckServer: string;
  pairScanVpsQrBtn: string;
  pairVpsQrPrefilledTitle: string;
  pairVpsQrPrefilledBody: string;
  pairServerUrlError: string;
  pairServerUnreachable: string;
  pairAccountLogin: string;
  pairAccountSetup: string;
  pairModeVps: string;
  pairModeMac: string;
  pairAuthConfigured: string;
  pairAuthUnconfigured: string;
  pairUsernameLabel: string;
  pairPasswordLabel: string;
  pairPasswordMinSuffix: string;
  pairPasswordSetupPlaceholder: string;
  pairPasswordLoginPlaceholder: string;
  pairFallbackUrlsLabel: string;
  pairDeviceNameLabel: string;
  pairDeviceIosPlaceholder: string;
  pairDeviceOtherPlaceholder: string;
  pairSubmitSetup: string;
  pairSubmitLogin: string;
  pairFillRequiredFields: string;
  pairLoginFailed: string;
  pairValidHostUrlError: string;
  pairCameraPermissionError: string;
  pairInvalidQrError: string;
  pairScannerA11y: string;
  pairScanActiveMsg: string;
  pairScanIdleMsg: string;
  pairCancelScan: string;
  pairDirectConnectTitle: string;
  pairDirectConnectSub: string;
  pairCloseQrCamera: string;
  pairStartQrScan: string;
  pairManualLinkBtn: string;
  pairManualTitle: string;
  pairManualCloseA11y: string;
  pairManualHostUrlLabel: string;
  pairManualTokenLabel: string;
  pairManualTokenPlaceholder: string;
  pairConnectToHostBtn: string;
  pairIosAtsWarning: string;
  pairSwitchToLoginBtn: string;
  pairSwitchToSetupBtn: string;
  pairSetupBootstrapTitle: string;
  pairSetupBootstrapBody: string;
  pairBootstrapTokenLabel: string;
  pairBootstrapTokenPlaceholder: string;
  shellReconnectHostAction: string;
  shellSignOutHostAction: string;

  // Settings Screen (settings.tsx)
  settingsUnpairConfirmTitle: string;
  settingsUnpairConfirmMsg: string;
  settingsUnpairConfirmAction: string;
  settingsPartialLoadError: string;
  settingsSavedHostsEyebrow: string;
  settingsAddHostBtn: string;
  settingsActiveBadge: string;
  settingsDeleteHostA11y: string;
  settingsConnEyebrow: string;
  settingsVpsDomainBadge: string;
  settingsLocalMacBadge: string;
  settingsLatencyStatus: string;
  settingsConnectedEncrypted: string;
  settingsReloadHostStatusA11y: string;
  settingsRouteModeLabel: string;
  settingsRouteModeAuto: string;
  settingsRouteModePinned: string;
  settingsRouteAutoNotice: string;
  settingsRoutePinnedNotice: string;
  settingsPrimaryUrlLabel: string;
  settingsFallbackUrlLabel: string;
  settingsTestingRoutes: string;
  settingsSaveTestRoutes: string;
  settingsInvalidPrimaryUrl: string;
  settingsRoutePrimaryFailed: string;
  settingsRoutePrimaryOk: string;
  settingsAllRoutesFailed: string;
  settingsRouteSwitched: string;
  settingsRouteTestedOk: string;
  settingsRouteTestError: string;
  settingsRouteFailLabel: string;
  settingsDevicesEyebrow: string;
  settingsRequireNewDeviceApproval: string;
  settingsRequireNewDeviceSub: string;
  settingsPolicyAdminPinPlaceholder: string;
  settingsApplyPolicy: string;
  settingsLoadingDevices: string;
  settingsNoDeviceSessions: string;
  settingsStatusPending: string;
  settingsStatusRevoked: string;
  settingsStatusActive: string;
  settingsCurrentDeviceSuffix: string;
  settingsApprove: string;
  settingsSignOutDevice: string;
  settingsRevoke: string;
  settingsDeviceLoadFailed: string;
  settingsPolicyEnabled: string;
  settingsPolicyDisabled: string;
  settingsPolicyFailed: string;
  settingsPolicyNeedPin: string;
  settingsDeviceApproved: string;
  settingsDeviceApproveFailed: string;
  settingsDeviceRevoked: string;
  settingsDeviceRevokeFailed: string;
  settingsDeviceNeedPin: string;
  settingsConfirmAdminPinBtn: string;
  settingsHostVersionLabel: string;
  settingsPreferencesEyebrow: string;
  settingsLanguageTitle: string;
  settingsLanguageSubtitle: string;
  settingsLanguageId: string;
  settingsLanguageEn: string;
  settingsThemeTitle: string;
  settingsThemeSubtitle: string;
  settingsThemeA11y: string;
  settingsThemeSystem: string;
  settingsThemeDark: string;
  settingsThemeLight: string;
  settingsThemeSaveFailed: string;
  settingsAppPinTitle: string;
  settingsAppPinEnabledSub: string;
  settingsAppPinDisabledSub: string;
  settingsAppPinPromptCurrent: string;
  settingsAppPinCurrentPlaceholder: string;
  settingsAppPinNewPlaceholder: string;
  settingsAppPinCreatePlaceholder: string;
  settingsAppPinConfirmPlaceholder: string;
  settingsAppPinUpdateBtn: string;
  settingsAppPinEnableBtn: string;
  settingsAppPinDisableBtn: string;
  settingsAppPinLockBtn: string;
  settingsAppPinLengthError: string;
  settingsAppPinMismatchError: string;
  settingsAppPinUpdated: string;
  settingsAppPinEnabled: string;
  settingsAppPinSaveFailed: string;
  settingsAppPinDisabled: string;
  settingsAppPinDisableFailed: string;
  settingsRdHostTitle: string;
  settingsRdMacTitle: string;
  settingsRdEnabledSub: string;
  settingsRdDisabledVpsSub: string;
  settingsRdDisabledMacSub: string;
  settingsRdEnableBtn: string;
  settingsRdEnablingBtn: string;
  settingsRdDisabledNotice: string;
  settingsRdDisableFailed: string;
  settingsRdNeedPinNotice: string;
  settingsRdEnabledNotice: string;
  settingsRdEnableFailed: string;
  settingsBotStyleEyebrow: string;
  settingsDefaultShapePrefix: string;
  settingsNoAgents: string;
  settingsBotShapeA11y: string;
  settingsBotColorA11y: string;
  settingsProviderModelLabel: string;
  settingsRefreshLive: string;
  settingsRefreshing: string;
  settingsSearchModelPlaceholder: string;
  settingsNoModelMatch: string;
  settingsCustomModelIdPlaceholder: string;
  settingsSystemPromptLabel: string;
  settingsSystemPromptPlaceholder: string;
  settingsPrivilegedAgentPinPrompt: string;
  settingsSaveWithPin: string;
  settingsSaveModelPromptBtn: string;
  settingsFullAccessPromptNeedPin: string;
  settingsPrivilegedProviderNeedPin: string;
  settingsAgentConfigSaved: string;
  settingsAgentConfigFailed: string;
  settingsAgentPinRequired403: string;
  settingsShapeUpdatedAgent: string;
  settingsShapeUpdatedDefault: string;
  settingsShapeUpdateFailed: string;
  settingsSelectAgentFirstForColor: string;
  settingsColorUpdated: string;
  settingsColorUpdateFailed: string;
  settingsRefreshModelsFailed: string;
  settingsProviderLiveTag: string;
  settingsProviderCatalogTag: string;
  settingsTelemetryVpsEyebrow: string;
  settingsTelemetryMacEyebrow: string;
  settingsCpuLoadSub: string;
  settingsRamSub: string;
  settingsLoadingVpsTelemetry: string;
  settingsLoadingMacTelemetry: string;
  settingsRemoteAdminPinVps: string;
  settingsRemoteAdminPinMac: string;
  settingsRemoteAdminPinVpsSub: string;
  settingsRemoteAdminPinMacSub: string;
  settingsCheckingBadge: string;
  settingsConfiguredBadge: string;
  settingsUnsetBadge: string;
  settingsManagePin: string;
  settingsCurrentRemotePinPlaceholder: string;
  settingsOwnerPasswordVpsPlaceholder: string;
  settingsOwnerPasswordMacPlaceholder: string;
  settingsNewRemotePinPlaceholder: string;
  settingsUpdateAdminPinBtn: string;
  settingsEnableAdminPinBtn: string;
  settingsClearAdminPinBtn: string;
  settingsRemotePinLengthError: string;
  settingsRemotePinNeedCurrentUpdate: string;
  settingsRemotePinNeedCurrentClear: string;
  settingsRemotePinUpdated: string;
  settingsRemotePinEnabled: string;
  settingsRemotePinCleared: string;
  settingsRemotePinSaveFailed: string;
  settingsRemotePinClearFailed: string;
  settingsHostActionApprovalVps: string;
  settingsHostActionApprovalMac: string;
  settingsApprovalRequiredSub: string;
  settingsApprovalDirectSub: string;
  settingsApprovalNeedPinNotice: string;
  settingsApprovalRequiredNotice: string;
  settingsApprovalDirectNotice: string;
  settingsApprovalFailed: string;
  settingsVoiceEyebrow: string;
  settingsVoiceAutoSpeakTitle: string;
  settingsVoiceAutoSpeakSub: string;
  settingsVoiceWakeTitle: string;
  settingsVoiceWakeSub: string;
  settingsVoiceCoordinatorTitle: string;
  settingsVoiceCoordinatorSub: string;
  settingsVoiceCoordinatorAuto: string;
  settingsSpeechEngineTitle: string;
  settingsSpeechEngineSub: string;
  settingsSpeechLocalLabel: string;
  settingsSpeechLocalVpsLabel: string;
  settingsSpeechCloudLabel: string;
  settingsSpeechVoiceIdTitle: string;
  settingsSpeechVoiceEnTitle: string;
  settingsSpeechSpeedTitle: string;
  settingsTranscriptionEyebrow: string;
  settingsPrimaryTranscriptionTitle: string;
  settingsPrimaryTranscriptionSub: string;
  settingsWaveformTitle: string;
  settingsWaveformSub: string;
  settingsVoicePreviewTitle: string;
  settingsVoicePreviewBadge: string;
  settingsUsageEyebrow: string;
  settingsUsageRefresh: string;
  settingsUsageChecking: string;
  settingsUsageTurnsSummary: string;
  settingsUsageQuotaFallback: string;
  settingsUsageRemaining: string;
  settingsUnpairBtn: string;
  settingsUnpairingBtn: string;

  // Remote Desktop Screen (remote-desktop.tsx)
  rdPointerClick: string;
  rdPointerDoubleClick: string;
  rdPointerRightClick: string;
  rdPointerMove: string;
  rdPointerScrollUp: string;
  rdPointerScrollDown: string;
  rdSessionRefreshedAuto: string;
  rdFailedStartSession: string;
  rdFailedSendInput: string;
  rdFailedSwitchDisplay: string;
  rdSwitchingToVps: string;
  rdSwitchingToMac: string;
  rdSwitchedToApp: string;
  rdClipboardVpsLoaded: string;
  rdClipboardMacLoaded: string;
  rdKillSwitchReason: string;
  rdMacNodeDisconnected: string;
  rdMacNodeDisconnectFailed: string;
  rdKillSwitchTitle: string;
  rdKillSwitchMessage: string;
  rdKillSwitchConfirm: string;
  rdStreamActive: string;
  rdConnectingHostStream: string;
  rdConnectingMacStream: string;
  rdEnterPin: string;
  rdVpsDisabledTitle: string;
  rdMacDisabledTitle: string;
  rdVpsDisabledDesc: string;
  rdMacNotConnectedDesc: string;
  rdMacDisabledDesc: string;
  rdPinPlaceholderStored: string;
  rdPinPlaceholderRange: string;
  rdEnabledAck: string;
  rdEnableFailed: string;
  rdCheckAgain: string;
  rdMainDisplayFallback: string;
  rdVirtualVpsDisplayTag: string;
  rdKillNodeBtn: string;
  rdFullscreenBtn: string;
  rdFullscreenA11y: string;
  rdLockedBtn: string;
  rdLockBtn: string;
  rdUnlockScreenA11y: string;
  rdLockScreenA11y: string;
  rdDisplayAndFpsBtn: string;
  rdPinConfiguredBtn: string;
  rdPinBtn: string;
  rdReconnectStreamA11y: string;
  rdScreenPreviewA11y: string;
  rdWaitingVpsFrame: string;
  rdWaitingMacFrame: string;
  rdDragActiveBtn: string;
  rdDragModeBtn: string;
  rdDragDisableA11y: string;
  rdDragEnableA11y: string;
  rdScreenLockedBadge: string;
  rdTrackpadTitle: string;
  rdTrackpadSubDrag: string;
  rdTrackpadSubLocked: string;
  rdTrackpadSubDefault: string;
  rdAppsAction: string;
  rdKeyboardAction: string;
  rdShortcutsAction: string;
  rdDisplaySheetTitle: string;
  rdScreenSourceLabel: string;
  rdTapModeLabel: string;
  rdVpsMonitorLabel: string;
  rdChooseMonitorLabel: string;
  rdFrameRateLabel: string;
  rdAppsSheetTitle: string;
  rdActiveWindowPrefix: string;
  rdRunningAppsLabel: string;
  rdAppStatusActive: string;
  rdAppStatusSwitch: string;
  rdLoadingAppsMsg: string;
  rdNoAppsLoadedMsg: string;
  rdQuickLaunchLabel: string;
  rdOpenOtherAppLabel: string;
  rdLinuxAppPlaceholder: string;
  rdMacAppPlaceholder: string;
  rdKeyboardSheetTitle: string;
  rdTypeOrPasteLabel: string;
  rdTypeToTargetPlaceholder: string;
  rdTypeBtn: string;
  rdPasteBtn: string;
  rdNavShortcutsLabel: string;
  rdClipboardSyncLabel: string;
  rdClipboardPlaceholder: string;
  rdGetFromTarget: string;
  rdSendToTarget: string;
  rdFsSubPan: string;
  rdFsSubPinch: string;
  rdFsSubTrackpad: string;
  rdFsReadBtn: string;
  rdFsReadA11y: string;
  rdFsTouchLabel: string;
  rdFsTrackpadLabel: string;
  rdFsRotateBtn: string;
  rdFsRotateA11y: string;
  rdFsDragActive: string;
  rdFsDrag: string;
  rdFsHideBtn: string;
  rdFsHideA11y: string;
  rdFsShowBarA11y: string;
  rdFsOpenOtherAppPlaceholder: string;
  rdFsTypeOrPastePlaceholder: string;
  rdFsScrollUp: string;
  rdFsScrollDown: string;
  rdFsResetZoom: string;
  rdAdminPinSheetTitle: string;
  rdAdminPinDefaultNote: string;
  rdAdminPinInputPlaceholder: string;
  rdClearPinBtn: string;
  rdConnectBtn: string;

  // Chat Screen (chat/[agentId].tsx)
  chatAgentNotFoundTitle: string;
  chatAgentNotFoundSub: string;
  chatBackToHub: string;
  chatLoadError: string;
  chatLoadThreadError: string;
  chatLoadEarlierError: string;
  chatSearchFailed: string;
  chatOpenMsgFailed: string;
  chatRenameThreadFailed: string;
  chatDeleteThreadFailed: string;
  chatCreateThreadFailed: string;
  chatAttachedFilesPrompt: string;
  chatSendFailed: string;
  chatStageAttachFailed: string;
  chatPhotoPermRequired: string;
  chatCannotReadImage: string;
  chatImageTooLarge: string;
  chatAttachPhotoFailed: string;
  chatFileTooLarge: string;
  chatUploadFileFailed: string;
  chatAttachDocFailed: string;
  chatEmptyTextFile: string;
  chatPreviewLoadFailed: string;
  chatDownloadHttpError: string;
  chatBrowserDownloadUnavailable: string;
  chatDownloadingFile: string;
  chatDownloadFailed: string;
  chatVoiceEmpty: string;
  chatTranscribeFailed: string;
  chatMicPermDictation: string;
  chatDictationStartFailed: string;
  chatWebRecordUnsupported: string;
  chatVoiceEmptyRetry: string;
  chatMicDenied: string;
  chatCompactFailed: string;
  chatUpdateAgentFailed: string;
  chatElevateFullAccessLabel: string;
  chatUpdatePermModeFailed: string;
  chatEnableComputerUseLabel: string;
  chatDisableComputerUseFailed: string;
  chatAdminPinRejected: string;
  chatRefreshModelsFailed: string;
  chatDefaultModel: string;
  chatCopiedNotice: string;
  chatTtsUnavailable: string;
  chatSpeakFailed: string;
  chatNoMsgToCopy: string;
  chatCopyFailed: string;
  chatStartBeforeBranch: string;
  chatBranchFailed: string;
  chatSearchBtn: string;
  chatSearchA11y: string;
  chatModelBtn: string;
  chatModelA11y: string;
  chatCompactBtn: string;
  chatCompactA11y: string;
  chatMainThreadFallback: string;
  chatNewThreadBtn: string;
  chatNewThreadA11y: string;
  chatLoadEarlierLoading: string;
  chatLoadEarlierBtn: string;
  chatLoadingMessages: string;
  chatEmptyTitle: string;
  chatEmptySub: string;
  chatHideReasoning: string;
  chatShowReasoning: string;
  chatToolRunning: string;
  chatToolError: string;
  chatToolDone: string;
  chatWritingResponse: string;
  chatBlockTitlePrefix: string;
  chatBlockTapPreview: string;
  chatPinned: string;
  chatPin: string;
  chatStopSpeak: string;
  chatSpeak: string;
  chatJumpToBottom: string;
  chatJumpToBottomA11y: string;
  chatQueueLabel: string;
  chatSteerBtn: string;
  chatSteerFailed: string;
  chatCancelQueueFailed: string;
  chatDictatingTitle: string;
  chatProcessingVoiceTitle: string;
  chatUseVoiceBtn: string;
  chatAttachA11y: string;
  chatDictateA11y: string;
  chatComposerPlaceholder: string;
  chatStopAgentBtn: string;
  chatStopAgentFailed: string;
  chatSendPromptA11y: string;
  chatModelPickerTitle: string;
  chatProviderSection: string;
  chatDefaultModelMeta: string;
  chatActiveModelSection: string;
  chatNewBadge: string;
  chatCustomModelPlaceholder: string;
  chatProviderAccountsSection: string;
  chatReasoningEffortSection: string;
  chatPermissionModeSection: string;
  chatPermWorkspaceOnly: string;
  chatPermAsk: string;
  chatPermFullAccess: string;
  chatPermTurbo: string;
  chatComputerUseSection: string;
  chatComputerUseActive: string;
  chatComputerUseInactive: string;
  chatAdminPinRequiredTitle: string;
  chatAdminPinUnsetVps: string;
  chatAdminPinUnsetMac: string;
  chatAdminPinPlaceholder: string;
  chatVerifying: string;
  chatAuthorize: string;
  chatQuickActionsSection: string;
  chatAttachFileTile: string;
  chatCopyTextTile: string;
  chatShareCopyTile: string;
  chatBranchThreadTile: string;
  chatAttachModalTitle: string;
  chatPickPhotoBtn: string;
  chatPickFileBtn: string;
  chatOrAttachNoteSection: string;
  chatNoteNamePlaceholder: string;
  chatNoteBodyPlaceholder: string;
  chatPreparing: string;
  chatStageAttachmentBtn: string;
  chatContextModalTitle: string;
  chatUnpinMsg: string;
  chatPinMsg: string;
  chatBranchFromHere: string;
  chatEditMsgBtn: string;
  chatRetryMsgBtn: string;
  chatResendMsgBtn: string;
  chatCopyMsgText: string;
  chatShareCopyMsgText: string;
  chatStopReading: string;
  chatReadOnPhone: string;
  chatPlayOnMacSpeaker: string;
  chatDeleteMsgTitle: string;
  chatDeleteMsgConfirm: string;
  chatDeleteMsgBtn: string;
  chatToolNoOutput: string;
  chatBlockPreviewTab: string;
  chatBlockHtmlSourceTab: string;
  chatHtmlNoText: string;
  chatSearchModalTitle: string;
  chatSearchPlaceholder: string;
  chatSearchEmptyNoMatch: string;
  chatSearchEmptyPrompt: string;
  chatYouLabel: string;
  chatAgentFallback: string;
  chatManageThreadTitle: string;
  chatThreadTitleSection: string;
  chatThreadTitlePlaceholder: string;
  chatSaveThreadTitleBtn: string;
  chatDeleteThreadTitle: string;
  chatDeleteThreadConfirm: string;
  chatDeleteThreadBtn: string;
  chatFilePreviewDefaultTitle: string;
  chatLoadingFileContent: string;
  chatBinaryFileTitle: string;
  chatBinaryFileType: string;
  chatBinaryFileDesc: string;
  chatDownloadingBtn: string;
  chatDownloadBtn: string;
  chatDownloadShareBtn: string;
  chatTruncatedNotice: string;
  chatMarkdownViewRendered: string;
  chatMarkdownViewRaw: string;
  chatVideoOpenBtn: string;
  chatVideoReloadBtn: string;
  chatVideoStalledNotice: string;
  chatVideoUnsupportedCodec: string;
  chatVideoLoading: string;
  mcpGitHubBrowserConnected: string;
  mcpGitHubOAuthCancelled: string;
  mcpOpeningOAuthBrowser: string;
  mcpOAuthConnectedSuccess: string;
  mcpOAuthSignInFailed: string;
  mcpOAuthTimeout: string;
  mcpPresetSyncReady: string;
  mcpConnectFailed: string;
  mcpGitHubStartFailed: string;
  mcpBwEnterPasswordFirst: string;
  mcpBwUnlockedCount: string;

  // Agents Hub / Channels / Routines / Workflows (for Stage 4B agents.tsx)
  hubTabAgents: string;
  hubTabChannels: string;
  hubTabRoutines: string;
  hubTabWorkflows: string;
  hubUsageQueueTitle: string;
  hubPendingApprovals: string;
  hubAgentsReady: string;
  hubRemainingQuota: string;
  hubPinnedSection: string;
  hubGroupChannelsSection: string;
  hubActiveBotsCount: string;
  hubAllAgentsSection: string;
  hubNewBotBtn: string;
  hubNoAgentsTitle: string;
  hubNoAgentsSub: string;
  hubAgentStatusRunning: string;
  hubAgentStatusError: string;
  hubAgentStatusIdle: string;
  hubChannelsSection: string;
  hubCreateChannelBtn: string;
  hubNoChannelsTitle: string;
  hubNoChannelsSub: string;
  hubShowAllMessages: string;
  hubNoChannelMessages: string;
  hubChannelInputPlaceholder: string;
  hubRoutinesSection: string;
  hubNoRoutinesTitle: string;
  hubNoRoutinesSub: string;
  hubRoutinesAttentionBanner: string;
  hubEveryMinutes: string;
  hubRoutinePaused: string;
  hubRunBtn: string;
  hubRunningBtn: string;
  hubWorkflowsSection: string;
  hubNoWorkflowsTitle: string;
  hubNoWorkflowsSub: string;
  hubWorkflowNodesCount: string;
  hubWorkflowInputPlaceholder: string;
  hubWorkflowStatusRunning: string;
  hubWorkflowStatusCompleted: string;
  hubWorkflowStatusFailed: string;
  hubCreateBotTitle: string;
  hubBotNameLabel: string;
  hubBotNamePlaceholder: string;
  hubBotRoleLabel: string;
  hubBotRolePlaceholder: string;
  hubCreateBotBtn: string;
  hubCreatingBtn: string;
  hubBotNameRequired: string;
  hubBotCreatedNotice: string;
  hubCreateBotFailed: string;
  hubCreateChannelTitle: string;
  hubChannelNameLabel: string;
  hubChannelNamePlaceholder: string;
  hubChannelTopicLabel: string;
  hubChannelTopicPlaceholder: string;
  hubChannelMembersLabel: string;
  hubCreateChannelSubmit: string;
  hubChannelNameRequired: string;
  hubChannelCreatedNotice: string;
  hubCreateChannelFailed: string;
  hubChannelSentNotice: string;
  hubChannelSendFailed: string;
  hubRoutineStartedNotice: string;
  hubRoutineRunFailed: string;
  hubWorkflowStartedNotice: string;
  hubWorkflowRunFailed: string;
  hubVerifyAndRun: string;
  hubAutomationPinPrompt: string;
  hubAutomationPinRequired: string;
  hubNeedBotForChat: string;
  hubTurnsFallback: string;
  hubChannelMsgsLoadFailed: string;
  hubHostDataLoadFailed: string;
  hubEditBtn: string;
  hubDeleteConfirmTitle: string;
  hubDeleteConfirmMessage: string;
  hubDeletingBtn: string;
  hubPinModalTitle: string;
  hubPinModalCloseA11y: string;
  hubPinRangePlaceholder: string;
  hubVerifyingRun: string;
  hubAutomationKindRoutine: string;
  hubAutomationKindWorkflow: string;
  hubCloseCreateBotA11y: string;
  hubCloseCreateChannelA11y: string;
  hubBotProviderLabel: string;
  hubBotRefreshLive: string;
  hubBotRefreshing: string;
  hubBotRefreshModelsFailed: string;
  hubBotModelLabel: string;
  hubBotModelLiveTag: string;
  hubBotSearchModelPlaceholder: string;
  hubBotModelBadgeNew: string;
  hubBotNoModelMatch: string;
  hubBotCustomModelPlaceholder: string;
  hubBotPermModeLabel: string;
  hubBotPermWorkspace: string;
  hubBotPermAsk: string;
  hubBotPermFull: string;
  hubBotPermTurbo: string;
  hubBotPinRequiredTitle: string;
  hubBotPinUnsetVps: string;
  hubBotPinUnsetMac: string;
  hubBotPinNeededError: string;
  hubBotPinPlaceholder: string;
  hubNewRoutineBtn: string;
  hubNoRoutinesSubCrud: string;
  hubRoutineNextRun: string;
  hubRoutineLastStatus: string;
  hubRoutineEnabledLabel: string;
  hubRoutinePausedLabel: string;
  hubRoutineHandoffsCount: string;
  hubRoutineModalNewTitle: string;
  hubRoutineModalEditTitle: string;
  hubRoutineNameLabel: string;
  hubRoutineNamePlaceholder: string;
  hubRoutineAgentLabel: string;
  hubRoutinePromptLabel: string;
  hubRoutinePromptPlaceholder: string;
  hubRoutineScheduleTypeLabel: string;
  hubRoutineScheduleInterval: string;
  hubRoutineScheduleCron: string;
  hubRoutineIntervalLabel: string;
  hubRoutineCronLabel: string;
  hubRoutineCronPlaceholder: string;
  hubRoutineActiveSwitchLabel: string;
  hubRoutineCatchUpSwitchLabel: string;
  hubRoutineQuotaHoldChip: string;
  hubRoutineMissedChip: string;
  estopSectionTitle: string;
  estopEngageBtn: string;
  estopReleaseBtn: string;
  estopEngagedBanner: string;
  meetingsSectionTitle: string;
  hubRoutineHandoffsSection: string;
  hubRoutineHandoffToLabel: string;
  hubRoutineHandoffInstructionPlaceholder: string;
  hubRoutineHandoffAddBtn: string;
  hubRoutineHandoffEmpty: string;
  hubRoutineValidationName: string;
  hubRoutineValidationPrompt: string;
  hubRoutineValidationAgent: string;
  hubRoutineValidationInterval: string;
  hubRoutineValidationCron: string;
  hubRoutineCreatedNotice: string;
  hubRoutineUpdatedNotice: string;
  hubRoutineDeletedNotice: string;
  hubRoutineToggledNotice: string;
  hubRoutineSaveFailed: string;
  hubRoutineDeleteFailed: string;
  hubRoutineToggleFailed: string;
  hubRoutineHandoffAdded: string;
  hubRoutineHandoffDeleted: string;
  hubRoutineHandoffFailed: string;
  hubNewWorkflowBtn: string;
  hubNoWorkflowsSubCrud: string;
  hubWorkflowWebhookBadge: string;
  hubWorkflowRecentRunsLabel: string;
  hubWorkflowStepStatusPending: string;
  hubWorkflowModalNewTitle: string;
  hubWorkflowModalEditTitle: string;
  hubWorkflowNameLabel: string;
  hubWorkflowNamePlaceholder: string;
  hubWorkflowDescLabel: string;
  hubWorkflowDescPlaceholder: string;
  hubWorkflowWebhookSlugLabel: string;
  hubWorkflowWebhookSlugPlaceholder: string;
  hubWorkflowStepsLabel: string;
  hubWorkflowAddStepBtn: string;
  hubWorkflowStepTitle: string;
  hubWorkflowStepNamePlaceholder: string;
  hubWorkflowStepPromptPlaceholder: string;
  hubWorkflowStepMoveUp: string;
  hubWorkflowStepMoveDown: string;
  hubWorkflowValidationName: string;
  hubWorkflowValidationSteps: string;
  hubWorkflowValidationSlug: string;
  hubWorkflowCreatedNotice: string;
  hubWorkflowUpdatedNotice: string;
  hubWorkflowDeletedNotice: string;
  hubWorkflowSaveFailed: string;
  hubWorkflowDeleteFailed: string;
  hubAutomationInlinePinTitle: string;
  hubAutomationInlinePinSub: string;
  hubAutomationPinUnset: string;
  hubSaveWithPinBtn: string;

  // Wave 11A: DM Quote-Reply, Checkpoints & Undo Turn, Audit Log Viewer
  chatQuoteBtn: string;
  chatQuoteReplyAction: string;
  chatReplyingToLabel: string;
  chatClearReplyA11y: string;
  chatCheckpointsBtn: string;
  chatCheckpointsModalTitle: string;
  chatCheckpointsEmpty: string;
  chatCheckpointFilesChanged: string;
  chatCheckpointRestoredBadge: string;
  chatCheckpointUndoBtn: string;
  chatCheckpointUndoRestore: string;
  chatCheckpointUndoConfirmTitle: string;
  chatCheckpointUndoConfirmBody: string;
  chatCheckpointUndoSuccess: string;
  chatCheckpointUndoFailed: string;
  chatCheckpointRestorePinLabel: string;
  settingsAuditTitle: string;
  settingsAuditDesc: string;
  settingsAuditEmpty: string;
  settingsAuditViewBtn: string;
  settingsAuditModalTitle: string;
  settingsAuditFilterAll: string;
  settingsAuditCatSecurity: string;
  settingsAuditCatPermission: string;
  settingsAuditCatVault: string;
  settingsAuditCatTool: string;
  settingsAuditCatProvider: string;
  settingsAuditCatBridge: string;
  settingsAuditRefreshBtn: string;
  settingsAuditClearBtn: string;
  settingsAuditClearConfirmTitle: string;
  settingsAuditClearConfirmBody: string;
  settingsAuditClearedNotice: string;
  settingsAuditLoadFailed: string;
  settingsAuditClearFailed: string;
  settingsAuditPinPromptLabel: string;
  hubRoutinesViewList: string;
  hubRoutinesViewCalendar: string;
  hubRoutinesCalendarDayEmpty: string;
  hubRoutinesCalendarIntervalNote: string;
  hubRoutinesCalendarAllCount: string;
  hubRoutinesCalendarNextDaysTitle: string;
  settingsBridgesTitle: string;
  settingsBridgesDesc: string;
  settingsBridgesSummaryLine: string;
  settingsBridgesManageBtn: string;
  settingsWebhooksManageBtn: string;
  settingsBridgesModalTitle: string;
  settingsBridgesNewBtn: string;
  settingsBridgesEmpty: string;
  settingsBridgesPlatformLabel: string;
  settingsBridgesNameLabel: string;
  settingsBridgesNamePlaceholder: string;
  settingsBridgesTargetTypeLabel: string;
  settingsBridgesTargetTypeAgent: string;
  settingsBridgesTargetTypeChannel: string;
  settingsBridgesTargetTypeWorkflow: string;
  settingsBridgesTargetLabel: string;
  settingsBridgesBotTokenLabel: string;
  settingsBridgesBotTokenPlaceholder: string;
  settingsBridgesWebhookUrlLabel: string;
  settingsBridgesAllowedChatLabel: string;
  settingsBridgesAllowedSendersLabel: string;
  settingsBridgesCreateBtn: string;
  settingsBridgesCreatedNotice: string;
  settingsBridgesTestBtn: string;
  settingsBridgesTestingBtn: string;
  settingsBridgesTestOk: string;
  settingsBridgesTestFailed: string;
  settingsBridgesWaConnectBtn: string;
  settingsBridgesWaDisconnectBtn: string;
  settingsBridgesWaQrHint: string;
  settingsBridgesWaInitializing: string;
  settingsBridgesWaConnectedAs: string;
  settingsBridgesDeleteConfirmTitle: string;
  settingsBridgesDeleteConfirmBody: string;
  settingsBridgesPinPromptLabel: string;
  settingsWebhooksModalTitle: string;
  settingsWebhooksNewBtn: string;
  settingsWebhooksEmpty: string;
  settingsWebhooksNameLabel: string;
  settingsWebhooksNamePlaceholder: string;
  settingsWebhooksSlugLabel: string;
  settingsWebhooksSecretLabel: string;
  settingsWebhooksPromptLabel: string;
  settingsWebhooksCreateBtn: string;
  settingsWebhooksCreatedNotice: string;
  settingsWebhooksCopyUrlBtn: string;
  settingsWebhooksCopiedNotice: string;
  settingsWebhooksTriggersCount: string;
  settingsWebhooksDeleteConfirmTitle: string;
  settingsWebhooksDeleteConfirmBody: string;
  settingsWebhooksPinPromptLabel: string;
  chatPdfLoading: string;
  chatPdfReloadBtn: string;
  chatPdfAndroidHint: string;
  chatPdfOpenBtn: string;
  chatPdfLoadFailed: string;
  chatVideoNativeError: string;
  rdCodecH264Label: string;
  rdCodecJpegLabel: string;
  rdCodecFallbackNotice: string;
  closePanel: string;
  settingsBiometricUnlockDesc: string;
  settingsBiometricEnabledNotice: string;
  settingsBiometricDisabledNotice: string;
  settingsBiometricToggleFailed: string;
  settingsHostPersonalityNeedPin: string;
  settingsHostPersonalityUpdated: string;
  settingsHostPersonalityUpdateFailed: string;
  settingsHostPersonalityHint: string;
  settingsHostPersonalitySaveBtn: string;
  settingsRemoteBiometricTitle: string;
  settingsRemoteBiometricDesc: string;
  settingsRemoteBiometricDisabled: string;
  settingsSaveForBiometricTitle: string;
  settingsSaveForBiometricDesc: string;
  settingsSaveForBiometricA11y: string;
}

const ID: SapBotMobileStrings = {
  back: "Kembali",
  cancel: "Batal",
  close: "Tutup",
  save: "Simpan",
  deleteText: "Hapus",
  refresh: "Muat Ulang",
  retry: "Coba Lagi",
  done: "Selesai",
  open: "Buka",
  send: "Kirim",
  useAction: "Pakai",
  copy: "Salin",
  copied: "Disalin",
  active: "Aktif",
  inactive: "Nonaktif",
  loading: "Memuat...",
  connecting: "Menghubungkan...",
  connected: "Terhubung",
  disconnected: "Terputus",
  saving: "Menyimpan...",

  screenPairTitle: "Tautkan SapBot",
  screenHubTitle: "Hub Agen",
  screenChatTitle: "Obrolan Agen",
  screenRemoteDesktopTitle: "Remote Desktop",
  screenSettingsTitle: "Pengaturan Mobile",
  openPairingLinkBadge: "TAUTAN PAIRING TERBUKA",
  qrPairingDetectedBadge: "QR PAIRING TERDETEKSI",
  connectToHostTitle: "Hubungkan ke host ini?",
  deepLinkHostWarning:
    "Konfirmasi hanya jika Anda mengenali host ini (host tersimpan sebelumnya tetap disimpan). Jangan pernah menautkan URL yang tidak tepercaya.",
  qrHostWarning:
    "Konfirmasi hanya jika Anda mengenali host ini. Jangan pernah menautkan URL yang tidak tepercaya.",
  hostNameLabel: "NAMA HOST",
  endpointUrlLabel: "URL ENDPOINT",
  cannotReachHost: "Tidak dapat menjangkau host SapBot.",
  confirmLink: "Konfirmasi Tautan",

  dockHub: "Hub",
  dockChat: "Obrolan",
  dockChannels: "Kanal",
  dockScreen: "Layar",
  dockVpsScreen: "Layar VPS",
  dockMacScreen: "Layar Mac",
  dockSettings: "Pengaturan",
  hostNotPaired: "Belum Tertaut",
  hostVpsOnline: "VPS Aktif",
  hostMacOnline: "Mac Aktif",
  hostConnecting: "Menghubungkan",
  hostDisconnected: "Terputus",
  pendingApprovalA11y: "Persetujuan Agen Diperlukan",
  pendingApprovalBanner: "Persetujuan Agen Diperlukan ({count}) · Ketuk untuk buka",

  copyCode: "Salin",
  copiedCode: "Disalin",
  streamingCode: "Streaming...",
  codeBlockDefaultLang: "KODE",

  failedSubmitResponse: "Gagal mengirim respons.",
  terminalPermissionPending: "Izin Terminal Menunggu · {toolName}",
  deny: "Tolak",
  allow: "Izinkan",
  always: "Selalu",
  confirmationRequired: "Konfirmasi Diperlukan",
  apiKeyRequestBadge: "PERMINTAAN KUNCI API",
  envLabel: "Env: {envVar}",
  pasteKeyPlaceholder: "Tempel {keyName}...",
  agentQuestionBadge: "PERTANYAAN DARI AGEN",
  typeAnswerPlaceholder: "Atau ketik jawaban...",
  skip: "Lewati",
  pickOrTypeAnswerError: "Pilih opsi atau ketik jawaban terlebih dahulu, atau tekan Lewati.",
  submit: "Kirim",
  inputFormBadge: "FORMULIR INPUT",
  yes: "Ya",
  no: "Tidak",
  fieldRequiredError: "{label} wajib diisi.",
  connectServiceBadge: "HUBUNGKAN LAYANAN",
  saveAndConnect: "Simpan & Hubungkan",
  waitingBrowserLogin: "Menunggu Login Browser...",
  signInBrowserOAuth: "Login via Browser OAuth",
  orEnterTokenManually: "Atau masukkan token manual",
  hideManualToken: "Sembunyikan Token Manual",
  bearerTokenLabel: "Token Bearer / Kunci API",
  saveToken: "Simpan Token",
  editOAuthAppConfig: "Ubah Aplikasi OAuth",
  hideOAuthConfig: "Tutup Pengaturan OAuth",
  pasteCallbackPrompt: "Selesaikan login di browser, lalu tempel URL callback jika diminta:",
  completeOAuthBtn: "Selesaikan",
  enterClientIdFirst: "Masukkan OAuth Client ID terlebih dahulu.",
  saveAndSignIn: "Simpan & Login OAuth",

  pinLockedPill: "Terkunci PIN",
  pinSecurityBadge: "KUNCI KEAMANAN SAPBOT",
  enterAppPinTitle: "Masukkan PIN Aplikasi",
  pinGateSubtitle: "Sesi companion Anda dilindungi PIN lokal.",
  reloadKeychain: "Coba Muat Ulang Keychain",
  pinRangePlaceholder: "PIN 4–12 karakter",
  checking: "Memeriksa...",
  unlock: "Buka Kunci",
  resetting: "Mereset...",
  resetUnpairBtn: "Reset / Putuskan Pairing",
  forgotPinHelp:
    "Lupa PIN? Anda dapat mereset PIN & memutuskan tautan di perangkat ini lalu memasangkan ulang dari SapBot Desktop atau VPS.",
  resetPairingAlertTitle: "Reset / Putuskan Pairing?",
  resetPairingAlertMessage:
    "PIN Aplikasi lokal akan dihapus dan semua tautan host di perangkat ini akan diputuskan agar Anda bisa memasangkan ulang. Data di Mac/VPS tetap aman.",
  resetUnpairConfirm: "Reset & Putuskan",
  resetPinFailed: "Gagal mereset PIN dan pairing.",
  pinReadKeychainFailed:
    "Gagal membaca kunci PIN dari Keychain perangkat. Buka kunci perangkat lalu coba lagi.",
  pinReadKeychainShortFailed: "Gagal membaca kunci PIN dari Keychain perangkat.",
  pinCorruptError: "Data kunci PIN di perangkat rusak dan tidak dapat dibaca.",
  pinInvalidFormatError: "Format kunci PIN di perangkat tidak valid.",
  pinLengthError: "PIN Aplikasi harus terdiri dari {min} hingga {max} karakter.",
  pinLockedError: "Terlalu banyak percobaan salah. Coba lagi dalam {seconds} detik.",
  pinEmptyError: "Masukkan PIN Aplikasi Anda.",
  pinWrongLockedError: "PIN Aplikasi salah. Terkunci selama {seconds} detik.",
  pinWrongError: "PIN Aplikasi salah.",

  voiceTriggerA11y: "Panggil Asisten Suara Hai Sap",
  voiceToolChecking: "Memeriksa temuan {target}...",
  voiceToolDelegating: "Menugaskan {target}...",
  voiceToolCallingMcp: "Mengirim ke {target}...",
  voiceToolSearchingWeb: "Mencari di web...",
  voiceToolRunning: "Menjalankan {name}...",
  voiceDefaultThinker: "Default Thinker",
  voiceTtsUnavailable: "Audio suara belum tersedia di HP (konfigurasikan TTS ElevenLabs atau OpenAI).",
  voiceNoAgentReady: "Belum ada agen yang siap menerima perintah suara.",
  voiceSendFailed: "Gagal mengirim perintah suara.",
  voiceEmptyRecording: "Rekaman suara kosong. Coba ucapkan lebih jelas ke mikrofon.",
  voiceEmptyRecordingRetry: "Rekaman suara kosong. Coba ulangi bicara.",
  voiceTranscribeFailed: "Gagal mentranskripsi suara.",
  voiceNoSpeechDetected: "Tidak terdengar ucapan.",
  voiceNoSpeechRetry: "Tidak terdengar ucapan. Ketuk tombol mikrofon untuk mencoba lagi.",
  voiceMicPermissionRequired: "Izin mikrofon diperlukan untuk berbicara dengan Hai Sap.",
  voiceMicStartFailed: "Gagal memulai mikrofon.",
  voiceWebHttpsRequired: "Perekaman suara membutuhkan Aplikasi Mobile SapBot atau koneksi HTTPS.",
  voiceMicDenied: "Izin mikrofon ditolak.",
  voiceStatusListening: "Mendengarkan... Bicaralah sekarang (ketuk lagi untuk kirim)",
  voiceStatusTranscribing: "Mentranskripsi suara Anda...",
  voiceStatusThinking: "Sedang berpikir & berkoordinasi...",
  voiceStatusSpeaking: "Membacakan jawaban...",
  voiceStatusStandby: 'Standby Aktif · Ucapkan "Hai Sap" atau ketuk mikrofon',
  voiceStatusIdle: "Ketuk tombol mikrofon untuk mulai bicara",
  voiceModeSuffix: "{name} · Mode Suara",
  voiceTitleFallback: "Hai Sap · Mode Suara",
  voiceStandbyOn: "Standby ON",
  voiceStandby: "Standby",
  voiceToggleStandbyA11y: "Toggle Standby Panggilan Hai Sap",
  voiceTypeTextA11y: "Ketik perintah teks",
  voiceCloseModeA11y: "Tutup Mode Suara",
  voiceOpenFullChat: "Buka Obrolan Lengkap dengan {name}",
  voiceHintResearch: "Apa kesimpulan temuan riset terakhir?",
  voiceHintServerVps: "Cek status server VPS dan tugas hari ini.",
  voiceHintServerMac: "Cek status server Mac dan tugas hari ini.",
  voiceQuickInputPlaceholder: 'Ketik cepat ke "Hai Sap"...',
  voiceSendTextA11y: "Kirim perintah teks ke Hai Sap",
  voiceMute: "Bisukan",
  voiceStopSpeechA11y: "Stop suara jawaban",
  voiceTurnOffStandbyA11y: "Matikan standby",
  voiceFinishSpeakA11y: "Selesai bicara & kirim",
  voiceStartSpeakA11y: "Mulai bicara",
  voiceCloseScreenA11y: "Tutup layar suara",
  voiceProcess: "Proses",
  voiceSpeak: "Bicara",
  voiceWakeCommandPrompt:
    "Halo Sap! Sapa saya secara singkat dan tanyakan apa yang bisa kamu bantu sekarang.",

  pairReadyPill: "Siap Ditautkan",
  pairAddHostTitle: "Tambah Host SapBot",
  pairConnectTitle: "Hubungkan ke SapBot",
  pairSubtitle: "Masuk via akun server VPS HTTPS atau pindai kode QR untuk mode Local Mac",
  pairTabAccount: "Masuk dengan alamat server",
  pairTabQr: "Pindai QR dari SapBot",
  pairAdditionalSettingsShow: "Pengaturan tambahan (URL cadangan & nama perangkat)",
  pairAdditionalSettingsHide: "Sembunyikan pengaturan tambahan",
  pairPendingTitle: "Menunggu Persetujuan Perangkat",
  pairPendingBody:
    'Perangkat "{deviceName}" menunggu persetujuan dari perangkat utama. Buka Pengaturan → Perangkat Aktif di perangkat utama lalu ketuk Setujui, kemudian tekan Masuk lagi.',
  pairServerUrlLabel: "DOMAIN HTTPS / URL SERVER",
  pairCheckingServer: "Mengecek...",
  pairCheckServer: "Cek Server",
  pairScanVpsQrBtn: "Scan QR",
  pairVpsQrPrefilledTitle: "URL VPS Terisi dari QR",
  pairVpsQrPrefilledBody:
    "Masukkan username & password Pemilik untuk masuk. Kode QR hanya berisi alamat server.",
  pairServerUrlError: "Masukkan domain HTTPS atau URL server SapBot terlebih dahulu.",
  pairServerUnreachable: "Server tidak dapat dijangkau.",
  pairAccountLogin: "Masuk Akun",
  pairAccountSetup: "Buat Akun Owner",
  pairModeVps: "VPS 24/7",
  pairModeMac: "Local Mac",
  pairAuthConfigured: "Akun aktif",
  pairAuthUnconfigured: "Belum setup admin",
  pairUsernameLabel: "USERNAME",
  pairPasswordLabel: "PASSWORD",
  pairPasswordMinSuffix: "(MIN. 8 KARAKTER)",
  pairPasswordSetupPlaceholder: "Buat password kuat",
  pairPasswordLoginPlaceholder: "Masukkan password",
  pairFallbackUrlsLabel: "URL CADANGAN / FAILOVER (OPSIONAL)",
  pairDeviceNameLabel: "NAMA PERANGKAT INI (OPSIONAL)",
  pairDeviceIosPlaceholder: "iPhone Utama",
  pairDeviceOtherPlaceholder: "Perangkat Mobile",
  pairSubmitSetup: "Buat Akun Owner & Masuk",
  pairSubmitLogin: "Masuk ke Server",
  pairFillRequiredFields: "Isi URL Server, Username, dan Password terlebih dahulu.",
  pairLoginFailed: "Gagal masuk ke server SapBot.",
  pairValidHostUrlError: "Masukkan URL host yang valid terlebih dahulu.",
  pairCameraPermissionError: "Izin kamera diperlukan untuk memindai kode QR SapBot.",
  pairInvalidQrError: "Kode QR yang dipindai bukan tautan pairing atau URL server SapBot yang valid.",
  pairScannerA11y: "Area pemindai QR pairing",
  pairScanActiveMsg: "Arahkan kamera ke QR SapBot Desktop...",
  pairScanIdleMsg: "Ketuk kotak pemindai untuk memindai QR Server VPS atau Pairing Mac",
  pairCancelScan: "Batal Pindai",
  pairDirectConnectTitle: "Koneksi Langsung Wi-Fi LAN / Tailscale",
  pairDirectConnectSub: "Salin URL & token dari SapBot Desktop → Pengaturan → Tautkan Ponsel",
  pairCloseQrCamera: "Tutup Kamera QR",
  pairStartQrScan: "Pindai QR Pairing",
  pairManualLinkBtn: "Atau Masuk Manual URL & Token",
  pairManualTitle: "Masuk Manual Host Mac / VPS",
  pairManualCloseA11y: "Tutup masuk manual",
  pairManualHostUrlLabel: "URL Host Mac / VPS",
  pairManualTokenLabel: "Token Bearer",
  pairManualTokenPlaceholder: "Tempel token dari Tautkan Ponsel",
  pairConnectToHostBtn: "Hubungkan ke Host",
  pairIosAtsWarning:
    "Catatan iOS: App Transport Security dapat memblokir HTTP tanpa enkripsi pada alamat VPN/CGNAT (100.64.x.x). Disarankan memakai HTTPS (reverse proxy / tunnel TLS) atau Wi-Fi LAN lokal.",
  pairSwitchToLoginBtn: "Beralih ke Mode Login",
  pairSwitchToSetupBtn: "Beralih ke Mode Setup Awal",
  pairSetupBootstrapTitle: "Setup Akun Owner Pertama di VPS",
  pairSetupBootstrapBody:
    "Anda bisa membuat akun Owner dari SapBot Desktop Mac (Pengaturan → Tautkan Ponsel), atau langsung di sini dengan menempelkan Bootstrap Pairing Token VPS.",
  pairBootstrapTokenLabel: "BOOTSTRAP PAIRING TOKEN VPS",
  pairBootstrapTokenPlaceholder: "Tempel token pairing dari SapBot VPS / --print-pairing",
  shellReconnectHostAction: "Masuk Ulang",
  shellSignOutHostAction: "Putuskan",

  settingsUnpairConfirmTitle: "Putuskan Tautan Perangkat?",
  settingsUnpairConfirmMsg:
    "Perangkat ini akan diputuskan dari {hostName}. Anda harus memindai QR atau memasukkan token ulang untuk terhubung kembali.",
  settingsUnpairConfirmAction: "Putuskan",
  settingsPartialLoadError: "Sebagian pengaturan host gagal dimuat.",
  settingsSavedHostsEyebrow: "HOST TERSIMPAN ({count})",
  settingsAddHostBtn: "+ Tambah Host",
  settingsActiveBadge: "Aktif",
  settingsDeleteHostA11y: "Hapus host {name}",
  settingsConnEyebrow: "SAMBUNGAN SERVER & RUTE",
  settingsVpsDomainBadge: "VPS / Domain",
  settingsLocalMacBadge: "Local Mac",
  settingsLatencyStatus: "Status Latensi",
  settingsConnectedEncrypted: "Terhubung · Terenkripsi",
  settingsReloadHostStatusA11y: "Muat ulang status host",
  settingsRouteModeLabel: "Mode Failover Rute",
  settingsRouteModeAuto: "Auto Failover",
  settingsRouteModePinned: "Pinned (Kunci)",
  settingsRouteAutoNotice: "Failover otomatis aktif: berpindah ke rute tercepat saat terputus.",
  settingsRoutePinnedNotice: "Rute dikunci ke URL utama (Pinned).",
  settingsPrimaryUrlLabel: "URL Utama",
  settingsFallbackUrlLabel: "URL Cadangan (pisahkan koma)",
  settingsTestingRoutes: "Menguji Rute...",
  settingsSaveTestRoutes: "Simpan & Uji Rute",
  settingsInvalidPrimaryUrl:
    "URL Utama tidak valid. Contoh: https://sapbot.domainku.com, https://mac.tailnet.ts.net, atau http://192.168.1.50:4820",
  settingsRoutePrimaryFailed: "Rute utama baru gagal dijangkau ({error}). URL aktif tetap dipertahankan.",
  settingsRoutePrimaryOk: "Rute utama terjangkau ({latencyMs} ms) & disimpan.",
  settingsAllRoutesFailed: "Semua rute baru gagal dijangkau. URL aktif saat ini tidak diubah.",
  settingsRouteSwitched: "Rute utama tidak merespons · Disimpan & beralih ke {url}",
  settingsRouteTestedOk: "Berhasil diuji & disimpan · Menggunakan {url}",
  settingsRouteTestError: "Gagal menguji rute koneksi.",
  settingsRouteFailLabel: "Gagal",
  settingsDevicesEyebrow: "PERANGKAT AKTIF & SESI LOGIN",
  settingsRequireNewDeviceApproval: "Wajibkan Persetujuan Perangkat Baru",
  settingsRequireNewDeviceSub: "Login dari perangkat baru menunggu persetujuan perangkat yang sedang aktif",
  settingsPolicyAdminPinPlaceholder: "Remote Admin PIN (dari Mac/VPS)",
  settingsApplyPolicy: "Terapkan Kebijakan",
  settingsLoadingDevices: "Memuat sesi perangkat...",
  settingsNoDeviceSessions: "Belum ada sesi login perangkat (terhubung via token pairing).",
  settingsStatusPending: "Menunggu",
  settingsStatusRevoked: "Dicabut",
  settingsStatusActive: "Aktif",
  settingsCurrentDeviceSuffix: " (Perangkat Ini)",
  settingsApprove: "Setujui",
  settingsSignOutDevice: "Keluar Perangkat",
  settingsRevoke: "Cabut",
  settingsDeviceLoadFailed: "Gagal memuat daftar perangkat.",
  settingsPolicyEnabled: "Persetujuan perangkat baru diaktifkan.",
  settingsPolicyDisabled: "Persetujuan perangkat baru dimatikan.",
  settingsPolicyFailed: "Gagal mengubah kebijakan perangkat.",
  settingsPolicyNeedPin: "Masukkan Remote Admin PIN untuk mengubah kebijakan perangkat baru.",
  settingsDeviceApproved: 'Perangkat "{name}" disetujui.',
  settingsDeviceApproveFailed: "Gagal menyetujui perangkat.",
  settingsDeviceRevoked: 'Akses perangkat "{name}" dicabut.',
  settingsDeviceRevokeFailed: "Gagal mencabut perangkat.",
  settingsDeviceNeedPin: "Masukkan Remote Admin PIN untuk menyetujui atau mencabut akses perangkat.",
  settingsConfirmAdminPinBtn: "Konfirmasi PIN",
  settingsHostVersionLabel: "Versi Host",
  settingsPreferencesEyebrow: "PREFERENSI & KEAMANAN",
  settingsLanguageTitle: "Bahasa Aplikasi",
  settingsLanguageSubtitle: "Pilih bahasa antarmuka SapBot Mobile",
  settingsLanguageId: "Indonesia",
  settingsLanguageEn: "English",
  settingsThemeTitle: "Tema Horizon Matte Gelap",
  settingsThemeSubtitle: "Ubah tampilan gelap, terang, atau ikuti sistem perangkat",
  settingsThemeA11y: "Aktifkan tema Horizon gelap",
  settingsThemeSystem: "Sistem",
  settingsThemeDark: "Gelap",
  settingsThemeLight: "Terang",
  settingsThemeSaveFailed:
    "Tema diterapkan, tetapi gagal disimpan atau disinkronkan. Pilih lagi untuk mencoba ulang.",
  settingsAppPinTitle: "Kunci PIN Aplikasi",
  settingsAppPinEnabledSub: "Aktif · Ketuk tombol switch untuk kelola atau nonaktifkan PIN",
  settingsAppPinDisabledSub: "Nonaktif · Ketuk untuk mengatur PIN",
  settingsAppPinPromptCurrent: "Masukkan PIN saat ini untuk mengubah atau menonaktifkan PIN.",
  settingsAppPinCurrentPlaceholder: "PIN Aplikasi Saat Ini",
  settingsAppPinNewPlaceholder: "PIN Baru (4–12 karakter)",
  settingsAppPinCreatePlaceholder: "Buat PIN Baru (4–12 karakter)",
  settingsAppPinConfirmPlaceholder: "Konfirmasi PIN Aplikasi",
  settingsAppPinUpdateBtn: "Perbarui PIN",
  settingsAppPinEnableBtn: "Aktifkan PIN",
  settingsAppPinDisableBtn: "Nonaktifkan",
  settingsAppPinLockBtn: "Kunci",
  settingsAppPinLengthError: "PIN harus antara 4 hingga 12 digit atau karakter.",
  settingsAppPinMismatchError: "PIN baru dan konfirmasi tidak cocok.",
  settingsAppPinUpdated: "PIN aplikasi berhasil diperbarui.",
  settingsAppPinEnabled: "Kunci PIN aplikasi diaktifkan.",
  settingsAppPinSaveFailed: "Gagal menyimpan PIN aplikasi.",
  settingsAppPinDisabled: "Kunci PIN aplikasi dinonaktifkan.",
  settingsAppPinDisableFailed: "Gagal menonaktifkan PIN.",
  settingsRdHostTitle: "Remote Desktop Host",
  settingsRdMacTitle: "Remote Desktop Mac",
  settingsRdEnabledSub: "Aktif · Matikan di sini untuk memutus kontrol jarak jauh",
  settingsRdDisabledVpsSub: "Nonaktif · Aktifkan dengan PIN Admin (atau dari kontainer/host VPS)",
  settingsRdDisabledMacSub: "Nonaktif · Ketuk untuk mengaktifkan dengan PIN Admin Remote",
  settingsRdEnableBtn: "Aktifkan Remote Desktop",
  settingsRdEnablingBtn: "Mengaktifkan...",
  settingsRdDisabledNotice: "Remote Desktop dinonaktifkan.",
  settingsRdDisableFailed: "Gagal menonaktifkan Remote Desktop.",
  settingsRdNeedPinNotice: "Masukkan PIN Admin Remote untuk mengaktifkan Remote Desktop.",
  settingsRdEnabledNotice: "Remote Desktop berhasil diaktifkan.",
  settingsRdEnableFailed: "Gagal mengaktifkan Remote Desktop.",
  settingsBotStyleEyebrow: "BENTUK, WARNA & KONFIGURASI BOT",
  settingsDefaultShapePrefix: "Default: {shape}",
  settingsNoAgents: "Belum ada agen terhubung di host ini.",
  settingsBotShapeA11y: "Bentuk bot {label}",
  settingsBotColorA11y: "Pilih warna bot {hex}",
  settingsProviderModelLabel: "Provider & Model AI ({provider} · {shown}/{total}{live})",
  settingsRefreshLive: "Segarkan Live",
  settingsRefreshing: "Menyegarkan...",
  settingsSearchModelPlaceholder: "Cari model {provider} (mis. hydrogen, 5.5, gemini)...",
  settingsNoModelMatch: 'Tidak ada model yang cocok dengan "{query}".',
  settingsCustomModelIdPlaceholder: "ID model (mis. gemini-4-hydrogen-high / gpt-5.4)",
  settingsSystemPromptLabel: "Instruksi Sistem ({name})",
  settingsSystemPromptPlaceholder: "Tambahkan instruksi khusus untuk agen ini...",
  settingsPrivilegedAgentPinPrompt:
    "Masukkan Remote Admin PIN untuk mengubah instruksi/provider agen istimewa ini:",
  settingsSaveWithPin: "Simpan dengan PIN",
  settingsSaveModelPromptBtn: "Simpan Model & Instruksi",
  settingsFullAccessPromptNeedPin:
    "Agen ini memakai mode Izin Penuh. Masukkan Remote Admin PIN untuk mengubah instruksi sistem.",
  settingsPrivilegedProviderNeedPin: "Mengganti ke provider kustom/ACP memerlukan Remote Admin PIN.",
  settingsAgentConfigSaved: "Model & instruksi {name} disimpan.",
  settingsAgentConfigFailed: "Gagal menyimpan konfigurasi agen.",
  settingsAgentPinRequired403: "Diperlukan Remote Admin PIN untuk menyimpan perubahan istimewa agen ini.",
  settingsShapeUpdatedAgent: "Bentuk {name} & default diubah ke {shape}.",
  settingsShapeUpdatedDefault: "Bentuk default bot diubah ke {shape}.",
  settingsShapeUpdateFailed: "Gagal memperbarui bentuk bot.",
  settingsSelectAgentFirstForColor: "Buat atau pilih agen terlebih dahulu untuk menerapkan warna.",
  settingsColorUpdated: "Warna {name} diperbarui.",
  settingsColorUpdateFailed: "Gagal memperbarui warna bot.",
  settingsRefreshModelsFailed: "Gagal menyegarkan daftar model.",
  settingsProviderLiveTag: "Live",
  settingsProviderCatalogTag: "Katalog",
  settingsTelemetryVpsEyebrow: "TELEMETRI & KEBIJAKAN VPS",
  settingsTelemetryMacEyebrow: "TELEMETRI & KEBIJAKAN MAC",
  settingsCpuLoadSub: "Beban CPU ({cores} core)",
  settingsRamSub: "RAM ({used}/{total} GB)",
  settingsLoadingVpsTelemetry: "Memuat telemetri VPS...",
  settingsLoadingMacTelemetry: "Memuat telemetri host Mac...",
  settingsRemoteAdminPinVps: "PIN Admin Remote (VPS)",
  settingsRemoteAdminPinMac: "PIN Admin Remote (Mac)",
  settingsRemoteAdminPinVpsSub: "Untuk membuat/menaikkan izin agen, Remote Desktop, dan kebijakan VPS",
  settingsRemoteAdminPinMacSub:
    "Untuk membuat/menaikkan izin agen, Remote Desktop, dan kebijakan Mac dari HP",
  settingsCheckingBadge: "Cek...",
  settingsConfiguredBadge: "Terpasang",
  settingsUnsetBadge: "Belum Diatur",
  settingsManagePin: "Kelola PIN",
  settingsCurrentRemotePinPlaceholder: "PIN Admin Remote saat ini",
  settingsOwnerPasswordVpsPlaceholder: "Kata sandi pemilik VPS (opsional jika memakai token master)",
  settingsOwnerPasswordMacPlaceholder: "Kata sandi pemilik (opsional jika memakai QR/token master)",
  settingsNewRemotePinPlaceholder: "PIN Admin Remote baru (4–32 karakter)",
  settingsUpdateAdminPinBtn: "Perbarui PIN Admin",
  settingsEnableAdminPinBtn: "Aktifkan PIN Admin",
  settingsClearAdminPinBtn: "Hapus PIN Admin",
  settingsRemotePinLengthError: "PIN Admin Remote harus terdiri dari 4–32 karakter.",
  settingsRemotePinNeedCurrentUpdate: "Masukkan PIN Admin Remote saat ini untuk memperbarui.",
  settingsRemotePinNeedCurrentClear: "Masukkan PIN Admin Remote saat ini untuk menghapusnya.",
  settingsRemotePinUpdated: "PIN Admin Remote {host} berhasil diperbarui.",
  settingsRemotePinEnabled: "PIN Admin Remote {host} berhasil diaktifkan.",
  settingsRemotePinCleared: "PIN Admin Remote {host} telah dihapus.",
  settingsRemotePinSaveFailed: "Gagal menyimpan PIN Admin Remote.",
  settingsRemotePinClearFailed: "Gagal menghapus PIN Admin Remote.",
  settingsHostActionApprovalVps: "Persetujuan Aksi Host",
  settingsHostActionApprovalMac: "Persetujuan Aksi Mac",
  settingsApprovalRequiredSub: "Wajib · Ketuk untuk ubah ke Langsung (butuh PIN Admin)",
  settingsApprovalDirectSub: "Langsung · Ketuk untuk wajibkan persetujuan host (butuh PIN Admin)",
  settingsApprovalNeedPinNotice:
    "Masukkan PIN Admin Remote untuk mengubah kebijakan persetujuan Remote Control.",
  settingsApprovalRequiredNotice: "Persetujuan Remote Control diwajibkan.",
  settingsApprovalDirectNotice: "Persetujuan Remote Control diubah ke mode Langsung (dengan PIN Admin).",
  settingsApprovalFailed: "Gagal mengubah kebijakan persetujuan.",
  settingsVoiceEyebrow: "PENGATURAN SUARA & HANDS-FREE",
  settingsVoiceAutoSpeakTitle: "Auto-Bacakan Jawaban (<spoken>)",
  settingsVoiceAutoSpeakSub: "Putar ringkasan suara otomatis saat app aktif",
  settingsVoiceWakeTitle: 'Mode Panggilan Hands-Free ("Hai Sap")',
  settingsVoiceWakeSub: "Standby asisten suara saat memakai headset/AirPods",
  settingsVoiceCoordinatorTitle: "Agen Koordinator Suara",
  settingsVoiceCoordinatorSub: "Pilih agen penerima perintah panggilan suara & hands-free",
  settingsVoiceCoordinatorAuto: "Otomatis (Default)",
  settingsSpeechEngineTitle: "Mesin Sintesis Suara (TTS)",
  settingsSpeechEngineSub: "Suara lokal host atau ElevenLabs Cloud untuk pemutaran di HP & VPS",
  settingsSpeechLocalLabel: "Suara Lokal Mac (Damayanti / Samantha)",
  settingsSpeechLocalVpsLabel: "Fallback Lokal / OpenAI TTS",
  settingsSpeechCloudLabel: "ElevenLabs Flash v2.5 (Cloud)",
  settingsSpeechVoiceIdTitle: "Suara Bahasa Indonesia",
  settingsSpeechVoiceEnTitle: "Suara Bahasa Inggris",
  settingsSpeechSpeedTitle: "Kecepatan Bicara",
  settingsTranscriptionEyebrow: "TRANSKRIPSI & SUARA",
  settingsPrimaryTranscriptionTitle: "Transkripsi Utama",
  settingsPrimaryTranscriptionSub: "Pilih model dikte Whisper / Cloud",
  settingsWaveformTitle: "Gelombang Suara",
  settingsWaveformSub: "Efek visual reaktif saat merekam dan membalas",
  settingsVoicePreviewTitle: "Pratinjau Gelombang Suara",
  settingsVoicePreviewBadge: "● Aktif",
  settingsUsageEyebrow: "PEMAKAIAN AI & KUOTA LIVE",
  settingsUsageRefresh: "Segarkan",
  settingsUsageChecking: "Mengecek...",
  settingsUsageTurnsSummary: "{turns} giliran di semua provider",
  settingsUsageQuotaFallback: "Kuota",
  settingsUsageRemaining: "{pct}% tersisa",
  settingsUnpairBtn: "Keluar & Putuskan Perangkat",
  settingsUnpairingBtn: "Mengeluarkan...",

  rdPointerClick: "Klik",
  rdPointerDoubleClick: "2x Klik",
  rdPointerRightClick: "Klik Kanan",
  rdPointerMove: "Geser",
  rdPointerScrollUp: "Gulir Naik",
  rdPointerScrollDown: "Gulir Turun",
  rdSessionRefreshedAuto: "Sesi diperbarui otomatis...",
  rdFailedStartSession: "Gagal memulai sesi Remote Desktop.",
  rdFailedSendInput: "Gagal mengirim perintah Remote Desktop.",
  rdFailedSwitchDisplay: "Gagal mengganti layar Remote Desktop.",
  rdSwitchingToVps: "Beralih ke layar VPS...",
  rdSwitchingToMac: "Beralih ke layar Mac...",
  rdSwitchedToApp: "Beralih ke {app}",
  rdClipboardVpsLoaded: "Papan klip VPS dimuat.",
  rdClipboardMacLoaded: "Papan klip Mac dimuat.",
  rdKillSwitchReason: "Darurat 1-Tap Kill-Switch dari SapBot Mobile",
  rdMacNodeDisconnected: "Mac Node berhasil diputus (Kill-Switch).",
  rdMacNodeDisconnectFailed: "Gagal memutus Mac Node.",
  rdKillSwitchTitle: "Putuskan Mac Node Sekarang?",
  rdKillSwitchMessage:
    "Sesi relay Mac Node ke VPS akan dihentikan segera (Kill-Switch). Anda perlu menyalakannya kembali dari Mac jika ingin menyambungkan lagi.",
  rdKillSwitchConfirm: "Putus Sekarang",
  rdStreamActive: "Aktif",
  rdConnectingHostStream: "Menghubungkan ke stream layar host...",
  rdConnectingMacStream: "Menghubungkan ke stream layar Mac...",
  rdEnterPin: "Masukkan PIN",
  rdVpsDisabledTitle: "Layar Virtual VPS belum aktif",
  rdMacDisabledTitle: "Remote Desktop dinonaktifkan di Mac",
  rdVpsDisabledDesc:
    "VPS ini berjalan tanpa layar virtual Xvfb (target `runner`) atau Remote Desktop dimatikan. Jika memakai `runner-desktop`, Anda dapat mengaktifkannya dengan PIN Admin Remote di bawah.",
  rdMacNotConnectedDesc: "Server VPS belum terhubung ke Mac Node, atau mode Mac Node sedang Off.",
  rdMacDisabledDesc:
    "Aktifkan Remote Desktop Mac langsung dari sini dengan PIN Admin Remote, atau melalui Pengaturan di SapBot Desktop Mac.",
  rdPinPlaceholderStored: "PIN Admin Remote (kosongkan untuk pakai PIN tersimpan)",
  rdPinPlaceholderRange: "PIN Admin Remote (4–32 karakter)",
  rdEnabledAck: "Remote Desktop diaktifkan.",
  rdEnableFailed: "Gagal mengaktifkan Remote Desktop.",
  rdCheckAgain: "Periksa Lagi",
  rdMainDisplayFallback: "Layar Utama",
  rdVirtualVpsDisplayTag: "Layar Virtual VPS",
  rdKillNodeBtn: "Kill Node",
  rdFullscreenBtn: "Penuh",
  rdFullscreenA11y: "Buka layar penuh",
  rdLockedBtn: "Terkunci",
  rdLockBtn: "Kunci",
  rdUnlockScreenA11y: "Buka kunci layar",
  rdLockScreenA11y: "Kunci layar untuk trackpad",
  rdDisplayAndFpsBtn: "Layar & FPS",
  rdPinConfiguredBtn: "PIN ✓",
  rdPinBtn: "PIN",
  rdReconnectStreamA11y: "Hubungkan ulang stream layar",
  rdScreenPreviewA11y: "Pratinjau layar {target}, ketuk untuk mengirim klik",
  rdWaitingVpsFrame: "Menunggu frame layar VPS...",
  rdWaitingMacFrame: "Menunggu frame layar Mac...",
  rdDragActiveBtn: "Drag: Aktif",
  rdDragModeBtn: "Mode Drag",
  rdDragDisableA11y: "Matikan mode drag",
  rdDragEnableA11y: "Aktifkan mode drag",
  rdScreenLockedBadge: "Layar Terkunci",
  rdTrackpadTitle: "Trackpad {target}",
  rdTrackpadSubDrag: "Mode Drag aktif · sentuh & geser untuk menyeret jendela/file di {target}",
  rdTrackpadSubLocked: "Scroll & geser aplikasi terkunci · gerakan jari khusus mengendalikan {target}",
  rdTrackpadSubDefault: "1 jari geser · 2 jari gulir (vertikal/horizontal) · ketuk untuk klik",
  rdAppsAction: "Aplikasi",
  rdKeyboardAction: "Keyboard",
  rdShortcutsAction: "Pintasan",
  rdDisplaySheetTitle: "Pengaturan Layar & Kursor",
  rdScreenSourceLabel: "Sumber Layar",
  rdTapModeLabel: "Mode Ketuk Layar",
  rdVpsMonitorLabel: "Monitor VPS",
  rdChooseMonitorLabel: "Pilih Monitor",
  rdFrameRateLabel: "Frame Rate Stream",
  rdAppsSheetTitle: "Aplikasi & Jendela {target}",
  rdActiveWindowPrefix: "Jendela aktif: {title}",
  rdRunningAppsLabel: "Aplikasi Sedang Berjalan",
  rdAppStatusActive: "Aktif",
  rdAppStatusSwitch: "Beralih",
  rdLoadingAppsMsg: "Mengambil daftar aplikasi dari {target}...",
  rdNoAppsLoadedMsg: "Daftar aplikasi belum termuat. Tekan Segarkan atau pilih peluncur cepat di bawah.",
  rdQuickLaunchLabel: "Peluncur Cepat",
  rdOpenOtherAppLabel: "Buka Aplikasi Lain",
  rdLinuxAppPlaceholder: "Nama aplikasi Linux (mis. chromium, code, xterm)...",
  rdMacAppPlaceholder: "Nama aplikasi Mac (mis. Slack, Xcode)...",
  rdKeyboardSheetTitle: "Keyboard & Papan Klip {target}",
  rdTypeOrPasteLabel: "Ketik atau Tempel ke {target} (Mendukung Unicode/Multiline)",
  rdTypeToTargetPlaceholder: "Ketik teks untuk dikirim ke {target}...",
  rdTypeBtn: "Ketik",
  rdPasteBtn: "Tempel",
  rdNavShortcutsLabel: "Navigasi & Pintasan {target}",
  rdClipboardSyncLabel: "Sinkronisasi Papan Klip {target}",
  rdClipboardPlaceholder: "Isi papan klip...",
  rdGetFromTarget: "Ambil dari {target}",
  rdSendToTarget: "Kirim ke {target}",
  rdFsSubPan: "1 jari geser layar",
  rdFsSubPinch: "Sentuh & cubit zoom",
  rdFsSubTrackpad: "Mode Trackpad",
  rdFsReadBtn: "Baca",
  rdFsReadA11y: "Zoom pas untuk membaca",
  rdFsTouchLabel: "Sentuh",
  rdFsTrackpadLabel: "Trackpad",
  rdFsRotateBtn: "Putar",
  rdFsRotateA11y: "Putar tampilan layar 90 derajat",
  rdFsDragActive: "Drag ✓",
  rdFsDrag: "Drag",
  rdFsHideBtn: "Sembunyi",
  rdFsHideA11y: "Sembunyikan toolbar layar penuh",
  rdFsShowBarA11y: "Tampilkan toolbar layar penuh",
  rdFsOpenOtherAppPlaceholder: "Buka aplikasi lain...",
  rdFsTypeOrPastePlaceholder: "Ketik atau tempel teks ke {target}...",
  rdFsScrollUp: "▲ Gulir",
  rdFsScrollDown: "▼ Gulir",
  rdFsResetZoom: "Reset 1x",
  rdAdminPinSheetTitle: "PIN Admin Remote Desktop",
  rdAdminPinDefaultNote:
    "Host memerlukan PIN Admin Remote untuk mengaktifkan stream layar dan kontrol input.",
  rdAdminPinInputPlaceholder: "Masukkan PIN Admin Remote Host...",
  rdClearPinBtn: "Hapus PIN",
  rdConnectBtn: "Hubungkan",

  chatAgentNotFoundTitle: "Agen tidak ditemukan",
  chatAgentNotFoundSub: "Bot ini mungkin telah dihapus atau ID rute tidak lagi valid.",
  chatBackToHub: "Kembali ke Hub",
  chatLoadError: "Gagal memuat percakapan.",
  chatLoadThreadError: "Gagal memuat utas.",
  chatLoadEarlierError: "Gagal memuat pesan sebelumnya.",
  chatSearchFailed: "Pencarian pesan gagal.",
  chatOpenMsgFailed: "Gagal membuka pesan.",
  chatRenameThreadFailed: "Gagal mengganti nama utas.",
  chatDeleteThreadFailed: "Gagal menghapus utas.",
  chatCreateThreadFailed: "Gagal membuat utas baru.",
  chatAttachedFilesPrompt: "[Terlampir {count} berkas]",
  chatSendFailed: "Gagal mengirim pesan.",
  chatStageAttachFailed: "Gagal menyiapkan lampiran.",
  chatPhotoPermRequired: "Izin galeri foto diperlukan untuk melampirkan gambar.",
  chatCannotReadImage: "Tidak dapat membaca gambar yang dipilih.",
  chatImageTooLarge: "Ukuran gambar melebihi batas 8,5 MB.",
  chatAttachPhotoFailed: "Gagal melampirkan foto.",
  chatFileTooLarge: "Ukuran file melebihi batas 8,5 MB.",
  chatUploadFileFailed: "Gagal mengunggah file.",
  chatAttachDocFailed: "Gagal melampirkan dokumen.",
  chatEmptyTextFile: "(File teks kosong)",
  chatPreviewLoadFailed: "Gagal memuat pratinjau file.",
  chatDownloadHttpError: "HTTP {status} saat mengunduh file.",
  chatBrowserDownloadUnavailable: "Unduhan peramban tidak tersedia.",
  chatDownloadingFile: "Mengunduh {name}...",
  chatDownloadFailed: "Gagal mengunduh file.",
  chatVoiceEmpty: "Rekaman suara kosong. Coba ucapkan lebih jelas atau lebih dekat ke mikrofon.",
  chatTranscribeFailed: "Transkripsi suara gagal.",
  chatMicPermDictation: "Izin mikrofon diperlukan untuk dikte suara.",
  chatDictationStartFailed: "Gagal memulai perekaman suara.",
  chatWebRecordUnsupported: "Rekam suara hanya didukung di Aplikasi Mobile, Web HTTPS, atau Desktop.",
  chatVoiceEmptyRetry: "Rekaman suara kosong. Coba ulangi dikte.",
  chatMicDenied: "Izin mikrofon ditolak.",
  chatCompactFailed: "Gagal meringkas utas.",
  chatUpdateAgentFailed: "Gagal memperbarui pengaturan agen.",
  chatElevateFullAccessLabel: "Naikkan mode izin ke Akses Penuh",
  chatUpdatePermModeFailed: "Gagal memperbarui mode izin.",
  chatEnableComputerUseLabel: "Aktifkan Computer Use (kontrol layar & input)",
  chatDisableComputerUseFailed: "Gagal menonaktifkan Computer Use.",
  chatAdminPinRejected: "PIN Admin Remote ditolak.",
  chatRefreshModelsFailed: "Gagal menyegarkan daftar model.",
  chatDefaultModel: "Model Default",
  chatCopiedNotice: "Teks disalin ke papan klip.",
  chatTtsUnavailable: "Audio suara belum tersedia di HP (konfigurasikan TTS ElevenLabs atau OpenAI).",
  chatSpeakFailed: "Gagal membacakan pesan.",
  chatNoMsgToCopy: "Belum ada pesan untuk disalin.",
  chatCopyFailed: "Gagal menyalin teks.",
  chatStartBeforeBranch: "Mulai percakapan dulu sebelum mencabang utas.",
  chatBranchFailed: "Gagal mencabang utas.",
  chatSearchBtn: "Cari",
  chatSearchA11y: "Cari pesan",
  chatModelBtn: "Model",
  chatModelA11y: "Pilih model dan izin agen",
  chatCompactBtn: "Ringkas",
  chatCompactA11y: "Ringkas utas",
  chatMainThreadFallback: "Utas Utama",
  chatNewThreadBtn: "+ Utas",
  chatNewThreadA11y: "Buat utas baru",
  chatLoadEarlierLoading: "Memuat pesan sebelumnya...",
  chatLoadEarlierBtn: "Muat pesan sebelumnya",
  chatLoadingMessages: "Memuat pesan...",
  chatEmptyTitle: "Mulai obrolan dengan {name}",
  chatEmptySub: "Kirim perintah, lampirkan file atau foto, atau ketik `/` untuk memilih templat cepat.",
  chatHideReasoning: "Sembunyikan Penalaran ▾",
  chatShowReasoning: "Lihat Penalaran ▸",
  chatToolRunning: "Memproses",
  chatToolError: "Gagal",
  chatToolDone: "Selesai",
  chatWritingResponse: "Menulis respons...",
  chatBlockTitlePrefix: "Tampilan · {title}",
  chatBlockTapPreview: "Ketuk untuk pratinjau detail",
  chatPinned: "Disematkan",
  chatPin: "Semat",
  chatStopSpeak: "Hentikan",
  chatSpeak: "Suara",
  chatJumpToBottom: "Ke terbaru",
  chatJumpToBottomA11y: "Lompat ke pesan terbaru",
  chatQueueLabel: "Antrean ({count})",
  chatSteerBtn: "Prioritaskan",
  chatSteerFailed: "Gagal memprioritaskan.",
  chatCancelQueueFailed: "Gagal membatalkan.",
  chatDictatingTitle: "Mendengarkan · ID/EN Auto",
  chatProcessingVoiceTitle: "Memproses suara ke teks...",
  chatUseVoiceBtn: "✓ Pakai Suara",
  chatAttachA11y: "Lampirkan file atau foto",
  chatDictateA11y: "Dikte suara",
  chatComposerPlaceholder: "Perintah ke {name}...",
  chatStopAgentBtn: "Henti",
  chatStopAgentFailed: "Gagal menghentikan proses.",
  chatSendPromptA11y: "Kirim perintah",
  chatModelPickerTitle: "Pilih Provider, Model & Aksi Utas",
  chatProviderSection: "Provider",
  chatDefaultModelMeta: "Model default",
  chatActiveModelSection: "Model Aktif ({shown}/{total}{live})",
  chatNewBadge: "Baru",
  chatCustomModelPlaceholder: "Atau ketik ID model khusus...",
  chatProviderAccountsSection: "Akun Provider ({count})",
  chatReasoningEffortSection: "Tingkat Penalaran",
  chatPermissionModeSection: "Mode Izin",
  chatPermWorkspaceOnly: "Hanya Workspace",
  chatPermAsk: "Minta Persetujuan",
  chatPermFullAccess: "Akses Penuh (PIN)",
  chatPermTurbo: "Mode Turbo (PIN)",
  chatComputerUseSection: "Computer Use (Layar & Input {host})",
  chatComputerUseActive: "Aktif (Ketuk Nonaktifkan)",
  chatComputerUseInactive: "Nonaktif (Ketuk Aktifkan · PIN)",
  chatAdminPinRequiredTitle: "Diperlukan PIN Admin Remote",
  chatAdminPinUnsetVps:
    "PIN Admin Remote belum diatur di Host VPS. Atur terlebih dahulu di tab Pengaturan → PIN Admin Remote (VPS).",
  chatAdminPinUnsetMac:
    "PIN Admin Remote belum diatur di Host Mac. Atur terlebih dahulu di SapBot Desktop → Pengaturan → Tautkan Ponsel.",
  chatAdminPinPlaceholder: "Masukkan PIN Admin Remote {host}",
  chatVerifying: "Memverifikasi...",
  chatAuthorize: "Otorisasi",
  chatQuickActionsSection: "Aksi Cepat Utas",
  chatAttachFileTile: "Lampir File",
  chatCopyTextTile: "Salin Teks",
  chatShareCopyTile: "Bagikan / Salin",
  chatBranchThreadTile: "Cabang Utas",
  chatAttachModalTitle: "Lampirkan File, Foto, atau Teks",
  chatPickPhotoBtn: "Pilih Foto",
  chatPickFileBtn: "Pilih File",
  chatOrAttachNoteSection: "Atau lampirkan catatan / potongan kode",
  chatNoteNamePlaceholder: "catatan.txt",
  chatNoteBodyPlaceholder: "Tempel isi teks atau kode...",
  chatPreparing: "Menyiapkan...",
  chatStageAttachmentBtn: "Siapkan Lampiran",
  chatContextModalTitle: "Aksi Pesan",
  chatUnpinMsg: "Lepas Sematan Pesan",
  chatPinMsg: "Sematkan Pesan",
  chatBranchFromHere: "Cabang Utas dari Sini",
  chatEditMsgBtn: "Ubah di Kolom Ketik",
  chatRetryMsgBtn: "Coba Ulangi Respons",
  chatResendMsgBtn: "Kirim Ulang Pesan Ini",
  chatCopyMsgText: "Salin Teks Pesan",
  chatShareCopyMsgText: "Bagikan / Salin Teks",
  chatStopReading: "Hentikan Pembacaan",
  chatReadOnPhone: "Bacakan di HP",
  chatPlayOnMacSpeaker: "Putar di Speaker Mac",
  chatDeleteMsgTitle: "Hapus Pesan?",
  chatDeleteMsgConfirm: "Pesan ini akan dihapus permanen dari utas percakapan.",
  chatDeleteMsgBtn: "Hapus Pesan dari Utas",
  chatToolNoOutput: "Belum ada output.",
  chatBlockPreviewTab: "Pratinjau",
  chatBlockHtmlSourceTab: "Sumber HTML",
  chatHtmlNoText: "(Konten visual HTML tanpa teks yang dapat diekstrak)",
  chatSearchModalTitle: "Cari Riwayat Pesan",
  chatSearchPlaceholder: "Kata kunci percakapan...",
  chatSearchEmptyNoMatch: "Tidak ada pesan yang cocok.",
  chatSearchEmptyPrompt: "Masukkan kata kunci lalu ketuk Cari.",
  chatYouLabel: "Anda",
  chatAgentFallback: "Agen",
  chatManageThreadTitle: "Kelola Utas",
  chatThreadTitleSection: "Judul Utas",
  chatThreadTitlePlaceholder: "Judul utas...",
  chatSaveThreadTitleBtn: "Simpan Nama Utas",
  chatDeleteThreadTitle: "Hapus Utas?",
  chatDeleteThreadConfirm: 'Utas "{title}" dan semua pesannya akan dihapus permanen.',
  chatDeleteThreadBtn: "Hapus Utas Ini",
  chatFilePreviewDefaultTitle: "Pratinjau File",
  chatLoadingFileContent: "Memuat isi file...",
  chatBinaryFileTitle: "Berkas Biner / Dokumen",
  chatBinaryFileType: "Tipe berkas: {type}",
  chatBinaryFileDesc:
    "Pratinjau teks tidak tersedia untuk berkas ini, tetapi Anda dapat mengunduh atau membukanya melalui aplikasi lain di perangkat Anda.",
  chatDownloadingBtn: "Mengunduh...",
  chatDownloadBtn: "Unduh File",
  chatDownloadShareBtn: "Unduh / Bagikan File",
  chatTruncatedNotice: "Menampilkan sebagian isi file (terpotong).",
  chatMarkdownViewRendered: "Tampilan",
  chatMarkdownViewRaw: "Teks Mentah",
  chatVideoOpenBtn: "Putar / Buka Video",
  chatVideoReloadBtn: "Muat Ulang Video",
  chatVideoStalledNotice: "Streaming video terganggu. Muat ulang atau unduh.",
  chatVideoUnsupportedCodec: "Format video tidak didukung pemutar inline. Gunakan Unduh / Putar Video.",
  chatVideoLoading: "Memuat video...",
  mcpGitHubBrowserConnected: "GitHub terhubung lewat browser!",
  mcpGitHubOAuthCancelled: "Login GitHub dibatalkan atau gagal.",
  mcpOpeningOAuthBrowser: "Membuka login browser untuk {name}...",
  mcpOAuthConnectedSuccess: "{name} berhasil terhubung lewat Browser OAuth!",
  mcpOAuthSignInFailed: "Login OAuth gagal.",
  mcpOAuthTimeout: "Waktu tunggu login browser habis.",
  mcpPresetSyncReady: "{name} siap disinkronkan.",
  mcpConnectFailed: "Gagal menghubungkan MCP.",
  mcpGitHubStartFailed: "Gagal memulai login GitHub.",
  mcpBwEnterPasswordFirst: "Masukkan master password Bitwarden terlebih dahulu.",
  mcpBwUnlockedCount: "Bitwarden terbuka ({count} item).",

  hubTabAgents: "Agen",
  hubTabChannels: "Kanal",
  hubTabRoutines: "Rutinitas",
  hubTabWorkflows: "Alur",
  hubUsageQueueTitle: "PEMAKAIAN & ANTREAN {host}",
  hubPendingApprovals: "{count} Izin Menunggu",
  hubAgentsReady: "{count} Agen Siap",
  hubRemainingQuota: "Sisa {pct}%",
  hubPinnedSection: "DISEMATKAN",
  hubGroupChannelsSection: "KANAL GRUP (TANPA #)",
  hubActiveBotsCount: "{count} bot aktif",
  hubAllAgentsSection: "SEMUA AGEN ({count})",
  hubNewBotBtn: "Bot Baru",
  hubNoAgentsTitle: "Belum ada agen",
  hubNoAgentsSub: "Ketuk + Bot Baru atau buat agen di SapBot Desktop.",
  hubAgentStatusRunning: "Aktif",
  hubAgentStatusError: "Error",
  hubAgentStatusIdle: "Siaga",
  hubChannelsSection: "KANAL GRUP & STATUS ESTAFET",
  hubCreateChannelBtn: "Buat Kanal",
  hubNoChannelsTitle: "Belum ada kanal grup",
  hubNoChannelsSub: "Ketuk + Buat Kanal atau buat dari SapBot Desktop.",
  hubShowAllMessages: "Tampilkan semua {count} pesan",
  hubNoChannelMessages: "Belum ada pesan di kanal ini.",
  hubChannelInputPlaceholder: "Kirim pesan atau @Agen...",
  hubRoutinesSection: "RUTINITAS TERJADWAL {host}",
  hubNoRoutinesTitle: "Belum ada rutinitas",
  hubNoRoutinesSub: "Buat rutinitas cron/interval di SapBot Desktop.",
  hubRoutinesAttentionBanner:
    "Perhatian: {failing} rutinitas gagal · {workflows} alur terjeda/gagal · {waits} tunggu agen terbuka · {deliveries} pengiriman tertunda/gagal",
  hubEveryMinutes: "Setiap {minutes}m",
  hubRoutinePaused: "Dijeda",
  hubRunBtn: "Jalankan",
  hubRunningBtn: "Berjalan...",
  hubWorkflowsSection: "ALUR KERJA DAG MOBILE",
  hubNoWorkflowsTitle: "Belum ada alur DAG",
  hubNoWorkflowsSub: "Buat alur multi-agen di SapBot Desktop.",
  hubWorkflowNodesCount: "{count} node",
  hubWorkflowInputPlaceholder: "Input opsional untuk alur...",
  hubWorkflowStatusRunning: "Berjalan",
  hubWorkflowStatusCompleted: "Selesai",
  hubWorkflowStatusFailed: "Gagal",
  hubCreateBotTitle: "Buat Bot Baru",
  hubBotNameLabel: "Nama",
  hubBotNamePlaceholder: "mis. Asisten Deploy",
  hubBotRoleLabel: "Peran (Opsional)",
  hubBotRolePlaceholder: "mis. Peninjau Kode",
  hubCreateBotBtn: "Buat Bot",
  hubCreatingBtn: "Membuat...",
  hubBotNameRequired: "Nama bot wajib diisi.",
  hubBotCreatedNotice: 'Bot "{name}" berhasil dibuat.',
  hubCreateBotFailed: "Gagal membuat bot.",
  hubCreateChannelTitle: "Buat Kanal Grup Baru",
  hubChannelNameLabel: "Nama Kanal",
  hubChannelNamePlaceholder: "mis. tim-rilis",
  hubChannelTopicLabel: "Topik (Opsional)",
  hubChannelTopicPlaceholder: "mis. Koordinasi deploy dan review",
  hubChannelMembersLabel: "Anggota Bot ({count} dipilih)",
  hubCreateChannelSubmit: "Buat Kanal",
  hubChannelNameRequired: "Nama kanal wajib diisi.",
  hubChannelCreatedNotice: 'Kanal "{name}" berhasil dibuat.',
  hubCreateChannelFailed: "Gagal membuat kanal.",
  hubChannelSentNotice: "Pesan terkirim ke kanal grup.",
  hubChannelSendFailed: "Gagal mengirim ke kanal.",
  hubRoutineStartedNotice: "Rutinitas dijalankan di host {host}.",
  hubRoutineRunFailed: "Gagal menjalankan rutinitas.",
  hubWorkflowStartedNotice: "Alur DAG dijalankan di {host}.",
  hubWorkflowRunFailed: "Gagal menjalankan alur.",
  hubVerifyAndRun: "Verifikasi & Jalankan",
  hubAutomationPinPrompt: 'Masukkan PIN Admin Remote {host} untuk menjalankan {kind} "{label}".',
  hubAutomationPinRequired: "Masukkan PIN Admin Remote.",
  hubNeedBotForChat: "Belum ada agen. Buat bot terlebih dahulu untuk membuka obrolan.",
  hubTurnsFallback: "{count} giliran",
  hubChannelMsgsLoadFailed: "Gagal memuat pesan kanal.",
  hubHostDataLoadFailed: "Gagal memuat data dari host {host}.",
  hubEditBtn: "Ubah",
  hubDeleteConfirmTitle: "Hapus {kind}?",
  hubDeleteConfirmMessage: '"{name}" akan dihapus permanen.',
  hubDeletingBtn: "Menghapus...",
  hubPinModalTitle: "PIN Admin Remote Diperlukan",
  hubPinModalCloseA11y: "Tutup prompt PIN",
  hubPinRangePlaceholder: "PIN Admin Remote (4–32 karakter)",
  hubVerifyingRun: "Menjalankan...",
  hubAutomationKindRoutine: "rutinitas",
  hubAutomationKindWorkflow: "alur DAG",
  hubCloseCreateBotA11y: "Tutup buat bot",
  hubCloseCreateChannelA11y: "Tutup buat kanal",
  hubBotProviderLabel: "Provider",
  hubBotRefreshLive: "Segarkan Live",
  hubBotRefreshing: "Menyegarkan...",
  hubBotRefreshModelsFailed: "Gagal menyegarkan daftar model.",
  hubBotModelLabel: "Model ({shown}/{total}{live})",
  hubBotModelLiveTag: " · Live",
  hubBotSearchModelPlaceholder: "Cari model {provider}...",
  hubBotModelBadgeNew: " • Baru",
  hubBotNoModelMatch: 'Tidak ada model cocok dengan "{query}".',
  hubBotCustomModelPlaceholder: "Atau ketik ID model khusus...",
  hubBotPermModeLabel: "Mode Izin",
  hubBotPermWorkspace: "Workspace Saja",
  hubBotPermAsk: "Minta Persetujuan",
  hubBotPermFull: "Akses Penuh (PIN)",
  hubBotPermTurbo: "Mode Turbo (PIN)",
  hubBotPinRequiredTitle: "PIN Admin Remote {host} Diperlukan",
  hubBotPinUnsetVps:
    "PIN Admin Remote belum diatur di Host VPS. Atur di tab Pengaturan → PIN Admin Remote (VPS).",
  hubBotPinUnsetMac:
    "PIN Admin Remote belum diatur di Host Mac. Atur di SapBot Desktop → Pengaturan → Tautkan Ponsel.",
  hubBotPinNeededError: "Masukkan PIN Admin Remote Host {host} untuk membuat bot Akses Penuh.",
  hubBotPinPlaceholder: "Masukkan PIN Admin Remote",
  hubNewRoutineBtn: "Rutinitas Baru",
  hubNoRoutinesSubCrud: "Ketuk + Rutinitas Baru untuk menjadwalkan agen otomatis.",
  hubRoutineNextRun: "Berikutnya: {time}",
  hubRoutineLastStatus: "Status terakhir: {status}",
  hubRoutineEnabledLabel: "Aktif",
  hubRoutinePausedLabel: "Dijeda",
  hubRoutineHandoffsCount: "{count} estafet",
  hubRoutineModalNewTitle: "Buat Rutinitas Baru",
  hubRoutineModalEditTitle: "Ubah Rutinitas",
  hubRoutineNameLabel: "Nama Rutinitas",
  hubRoutineNamePlaceholder: "mis. Ringkasan Pagi",
  hubRoutineAgentLabel: "Agen Pelaksana",
  hubRoutinePromptLabel: "Prompt Rutinitas",
  hubRoutinePromptPlaceholder: "Apa yang harus dijalankan agen saat jadwal tiba...",
  hubRoutineScheduleTypeLabel: "Jenis Jadwal",
  hubRoutineScheduleInterval: "Interval (Menit)",
  hubRoutineScheduleCron: "Ekspresi Cron",
  hubRoutineIntervalLabel: "Setiap (menit)",
  hubRoutineCronLabel: "Cron (5 kolom)",
  hubRoutineCronPlaceholder: "mis. 0 9 * * 1-5",
  hubRoutineActiveSwitchLabel: "Aktifkan jadwal otomatis",
  hubRoutineCatchUpSwitchLabel: "Susul sekali jika terlewat saat tidur",
  hubRoutineQuotaHoldChip: "Tahan kuota (429)",
  hubRoutineMissedChip: "Terlewat {count}x",
  estopSectionTitle: "Emergency Stop (ESTOP)",
  estopEngageBtn: "Hentikan Semua (ESTOP)",
  estopReleaseBtn: "Lanjutkan (Release ESTOP)",
  estopEngagedBanner: "ESTOP Aktif — Semua agent & routine dijeda",
  meetingsSectionTitle: "Catatan Rapat (Meeting Notes)",
  hubRoutineHandoffsSection: "Estafet Rutinitas (Handoff)",
  hubRoutineHandoffToLabel: "Kirim ke Agen",
  hubRoutineHandoffInstructionPlaceholder: "Instruksi estafet (opsional)...",
  hubRoutineHandoffAddBtn: "Tambah Estafet",
  hubRoutineHandoffEmpty: "Belum ada estafet ke agen lain.",
  hubRoutineValidationName: "Nama rutinitas wajib diisi.",
  hubRoutineValidationPrompt: "Prompt rutinitas wajib diisi.",
  hubRoutineValidationAgent: "Pilih agen terlebih dahulu.",
  hubRoutineValidationInterval: "Interval harus antara 1 dan 43200 menit.",
  hubRoutineValidationCron: "Ekspresi cron wajib diisi pada mode Cron.",
  hubRoutineCreatedNotice: 'Rutinitas "{name}" berhasil dibuat.',
  hubRoutineUpdatedNotice: 'Rutinitas "{name}" berhasil diperbarui.',
  hubRoutineDeletedNotice: 'Rutinitas "{name}" dihapus.',
  hubRoutineToggledNotice: 'Rutinitas "{name}" {state}.',
  hubRoutineSaveFailed: "Gagal menyimpan rutinitas.",
  hubRoutineDeleteFailed: "Gagal menghapus rutinitas.",
  hubRoutineToggleFailed: "Gagal mengubah status rutinitas.",
  hubRoutineHandoffAdded: "Estafet rutinitas ditambahkan.",
  hubRoutineHandoffDeleted: "Estafet rutinitas dihapus.",
  hubRoutineHandoffFailed: "Gagal memperbarui estafet rutinitas.",
  hubNewWorkflowBtn: "Alur Baru",
  hubNoWorkflowsSubCrud: "Ketuk + Alur Baru untuk merangkai langkah multi-agen.",
  hubWorkflowWebhookBadge: "Webhook: /{slug}",
  hubWorkflowRecentRunsLabel: "Riwayat Eksekusi Terbaru",
  hubWorkflowStepStatusPending: "Menunggu",
  hubWorkflowModalNewTitle: "Buat Alur Kerja Baru",
  hubWorkflowModalEditTitle: "Ubah Alur Kerja",
  hubWorkflowNameLabel: "Nama Alur",
  hubWorkflowNamePlaceholder: "mis. Tinjau & Rilis",
  hubWorkflowDescLabel: "Deskripsi (Opsional)",
  hubWorkflowDescPlaceholder: "Ringkasan tujuan alur kerja...",
  hubWorkflowWebhookSlugLabel: "Slug Webhook (Opsional)",
  hubWorkflowWebhookSlugPlaceholder: "mis. deploy-hook (huruf, angka, -, _)",
  hubWorkflowStepsLabel: "Langkah Alur ({count})",
  hubWorkflowAddStepBtn: "Tambah Langkah",
  hubWorkflowStepTitle: "Langkah #{index}",
  hubWorkflowStepNamePlaceholder: "Nama langkah (mis. Analisis Kode)",
  hubWorkflowStepPromptPlaceholder: "Prompt langkah (pakai {{input}} atau {{prev}})...",
  hubWorkflowStepMoveUp: "Naik",
  hubWorkflowStepMoveDown: "Turun",
  hubWorkflowValidationName: "Nama alur wajib diisi.",
  hubWorkflowValidationSteps: "Tambahkan minimal satu langkah dengan nama, agen, dan prompt.",
  hubWorkflowValidationSlug: "Slug webhook hanya boleh huruf, angka, tanda hubung (-), atau garis bawah (_).",
  hubWorkflowCreatedNotice: 'Alur "{name}" berhasil dibuat.',
  hubWorkflowUpdatedNotice: 'Alur "{name}" berhasil diperbarui.',
  hubWorkflowDeletedNotice: 'Alur "{name}" dihapus.',
  hubWorkflowSaveFailed: "Gagal menyimpan alur kerja.",
  hubWorkflowDeleteFailed: "Gagal menghapus alur kerja.",
  hubAutomationInlinePinTitle: "PIN Admin Remote Diperlukan ({host})",
  hubAutomationInlinePinSub: "Host meminta PIN Admin Remote untuk menyimpan atau mengubah otomasi ini.",
  hubAutomationPinUnset: "PIN Admin Remote belum diatur di host {host}.",
  hubSaveWithPinBtn: "Simpan dengan PIN",

  chatQuoteBtn: "Kutip",
  chatQuoteReplyAction: "Kutip Pesan untuk Balas",
  chatReplyingToLabel: "Membalas {role}:",
  chatClearReplyA11y: "Hapus kutipan balasan",
  chatCheckpointsBtn: "Checkpoint",
  chatCheckpointsModalTitle: "Checkpoint & Undo Turn",
  chatCheckpointsEmpty: "Belum ada perubahan file pada utas ini.",
  chatCheckpointFilesChanged: "Checkpoint · {count} file diubah",
  chatCheckpointRestoredBadge: "Dipulihkan ({count} file)",
  chatCheckpointUndoBtn: "Pulihkan",
  chatCheckpointUndoRestore: "Batalkan pemulihan",
  chatCheckpointUndoConfirmTitle: "Pulihkan Checkpoint?",
  chatCheckpointUndoConfirmBody:
    "Pemulihan akan mengubah {count} file. Pulihkan seluruh folder, termasuk perubahan yang dibuat sesudahnya? Titik pemulihan akan disimpan.",
  chatCheckpointUndoSuccess: "Berhasil memulihkan {count} file workspace.",
  chatCheckpointUndoFailed: "Gagal memulihkan checkpoint.",
  chatCheckpointRestorePinLabel: "Masukkan Admin PIN untuk memulihkan {count} file dari checkpoint ini.",
  settingsAuditTitle: "LOG AUDIT KEAMANAN",
  settingsAuditDesc:
    "Catatan persetujuan izin, verifikasi Admin PIN, perubahan vault, bridge, dan aksi sensitif host.",
  settingsAuditEmpty: "Belum ada entri log audit.",
  settingsAuditViewBtn: "Lihat Log ({total})",
  settingsAuditModalTitle: "Log Audit Keamanan",
  settingsAuditFilterAll: "Semua",
  settingsAuditCatSecurity: "Keamanan",
  settingsAuditCatPermission: "Izin",
  settingsAuditCatVault: "Vault",
  settingsAuditCatTool: "Tool",
  settingsAuditCatProvider: "Provider",
  settingsAuditCatBridge: "Bridge",
  settingsAuditRefreshBtn: "Muat Ulang",
  settingsAuditClearBtn: "Bersihkan Log",
  settingsAuditClearConfirmTitle: "Bersihkan Log Audit?",
  settingsAuditClearConfirmBody:
    "Hapus seluruh catatan audit keamanan dari database host? Aksi ini memerlukan Admin PIN.",
  settingsAuditClearedNotice: "Berhasil membersihkan {count} entri audit.",
  settingsAuditLoadFailed: "Gagal memuat log audit.",
  settingsAuditClearFailed: "Gagal membersihkan log audit.",
  settingsAuditPinPromptLabel: "Masukkan Admin PIN untuk membersihkan log audit keamanan.",
  hubRoutinesViewList: "Daftar",
  hubRoutinesViewCalendar: "Kalender",
  hubRoutinesCalendarDayEmpty: "Tidak ada jadwal rutinitas pada hari ini.",
  hubRoutinesCalendarIntervalNote: "Tiap {minutes} mnt",
  hubRoutinesCalendarAllCount: "{count} jadwal",
  hubRoutinesCalendarNextDaysTitle: "JADWAL 7 HARI KE DEPAN",
  settingsBridgesTitle: "BRIDGE PESAN & WEBHOOK",
  settingsBridgesDesc:
    "Hubungkan WhatsApp QR, Telegram, Discord, Slack, dan terima pemicu HTTP webhook eksternal.",
  settingsBridgesSummaryLine: "{bridges} bridge aktif · {webhooks} webhook",
  settingsBridgesManageBtn: "Kelola Bridge ({count})",
  settingsWebhooksManageBtn: "Kelola Webhook ({count})",
  settingsBridgesModalTitle: "Messaging Bridges",
  settingsBridgesNewBtn: "+ Buat Bridge",
  settingsBridgesEmpty: "Belum ada messaging bridge yang dikonfigurasi.",
  settingsBridgesPlatformLabel: "Platform",
  settingsBridgesNameLabel: "Nama Bridge",
  settingsBridgesNamePlaceholder: "mis. WhatsApp Tim",
  settingsBridgesTargetTypeLabel: "Jenis Target",
  settingsBridgesTargetTypeAgent: "Agen",
  settingsBridgesTargetTypeChannel: "Kanal",
  settingsBridgesTargetTypeWorkflow: "Workflow",
  settingsBridgesTargetLabel: "Target",
  settingsBridgesBotTokenLabel: "Bot Token",
  settingsBridgesBotTokenPlaceholder: "Tempel token bot...",
  settingsBridgesWebhookUrlLabel: "Webhook URL",
  settingsBridgesAllowedChatLabel: "Allowed Chat / Channel ID (opsional)",
  settingsBridgesAllowedSendersLabel: "Allowed Senders / No. WA (pisah koma, opsional)",
  settingsBridgesCreateBtn: "Simpan Bridge",
  settingsBridgesCreatedNotice: "Bridge {name} berhasil dibuat.",
  settingsBridgesTestBtn: "Uji Kirim",
  settingsBridgesTestingBtn: "Menguji...",
  settingsBridgesTestOk: "Tes pengiriman bridge berhasil.",
  settingsBridgesTestFailed: "Tes bridge gagal: {error}",
  settingsBridgesWaConnectBtn: "Hubungkan QR",
  settingsBridgesWaDisconnectBtn: "Putus WA",
  settingsBridgesWaQrHint: "Pindai QR ini dari WhatsApp → Perangkat Tertaut di ponsel Anda.",
  settingsBridgesWaInitializing: "Menyiapkan QR WhatsApp...",
  settingsBridgesWaConnectedAs: "Terhubung sebagai {identity}",
  settingsBridgesDeleteConfirmTitle: "Hapus Bridge?",
  settingsBridgesDeleteConfirmBody: 'Hapus bridge "{name}"? Sesi koneksi aktif akan dihentikan.',
  settingsBridgesPinPromptLabel: "Masukkan Admin PIN untuk mengelola bridge.",
  settingsWebhooksModalTitle: "Webhook Routes",
  settingsWebhooksNewBtn: "+ Buat Webhook",
  settingsWebhooksEmpty: "Belum ada rute webhook eksternal.",
  settingsWebhooksNameLabel: "Nama Webhook",
  settingsWebhooksNamePlaceholder: "mis. Deploy Hook",
  settingsWebhooksSlugLabel: "Slug URL (a-z, 0-9, -, _)",
  settingsWebhooksSecretLabel: "Secret Bearer / Header (opsional)",
  settingsWebhooksPromptLabel: "Template Prompt",
  settingsWebhooksCreateBtn: "Simpan Webhook",
  settingsWebhooksCreatedNotice: "Webhook {name} berhasil dibuat.",
  settingsWebhooksCopyUrlBtn: "Salin URL",
  settingsWebhooksCopiedNotice: "URL webhook disalin / siap dibagikan.",
  settingsWebhooksTriggersCount: "{count}x dipicu",
  settingsWebhooksDeleteConfirmTitle: "Hapus Webhook?",
  settingsWebhooksDeleteConfirmBody: 'Hapus rute webhook "{name}"?',
  settingsWebhooksPinPromptLabel: "Masukkan Admin PIN untuk mengelola webhook.",
  chatPdfLoading: "Memuat pratinjau PDF...",
  chatPdfReloadBtn: "Muat Ulang",
  chatPdfAndroidHint: "PDF siap dibuka dengan pembaca dokumen di perangkat Android.",
  chatPdfOpenBtn: "Buka / Bagikan PDF",
  chatPdfLoadFailed: "Gagal memuat pratinjau PDF.",
  chatVideoNativeError: "Pemutar video gagal memuat media.",
  rdCodecH264Label: "H.264",
  rdCodecJpegLabel: "JPEG",
  rdCodecFallbackNotice: "Perangkat beralih ke mode JPEG kompatibel karena H.264 WebCodecs tidak tersedia.",
  closePanel: "Tutup panel",
  settingsBiometricUnlockDesc: "Gunakan {label} selain PIN Aplikasi saat membuka aplikasi.",
  settingsBiometricEnabledNotice: "{label} diaktifkan.",
  settingsBiometricDisabledNotice: "{label} dinonaktifkan.",
  settingsBiometricToggleFailed: "Gagal mengubah biometrik.",
  settingsHostPersonalityNeedPin: "Masukkan Admin PIN untuk menyimpan Host Personality.",
  settingsHostPersonalityUpdated: "Host Personality diperbarui.",
  settingsHostPersonalityUpdateFailed: "Gagal memperbarui Host Personality.",
  settingsHostPersonalityHint: "{count}/{max} · Admin PIN wajib bila aktif",
  settingsHostPersonalitySaveBtn: "Simpan Host Personality",
  settingsRemoteBiometricTitle: "{label} untuk PIN Admin Remote",
  settingsRemoteBiometricDesc:
    "PIN Admin disimpan terenkripsi di Keychain perangkat dan hanya terbuka lewat {label}.",
  settingsRemoteBiometricDisabled: "{label} untuk PIN Admin Remote dinonaktifkan.",
  settingsSaveForBiometricTitle: "Simpan untuk {label}",
  settingsSaveForBiometricDesc: "Buka otomatis di perangkat ini setelah verifikasi {label}.",
  settingsSaveForBiometricA11y: "Simpan Admin PIN untuk {label}",
};

const EN: SapBotMobileStrings = {
  back: "Back",
  cancel: "Cancel",
  close: "Close",
  save: "Save",
  deleteText: "Delete",
  refresh: "Refresh",
  retry: "Retry",
  done: "Done",
  open: "Open",
  send: "Send",
  useAction: "Use",
  copy: "Copy",
  copied: "Copied",
  active: "Active",
  inactive: "Inactive",
  loading: "Loading...",
  connecting: "Connecting...",
  connected: "Connected",
  disconnected: "Disconnected",
  saving: "Saving...",

  screenPairTitle: "Pair SapBot",
  screenHubTitle: "Agent Hub",
  screenChatTitle: "Agent Chat",
  screenRemoteDesktopTitle: "Remote Desktop",
  screenSettingsTitle: "Mobile Settings",
  openPairingLinkBadge: "PAIRING LINK OPENED",
  qrPairingDetectedBadge: "QR PAIRING DETECTED",
  connectToHostTitle: "Connect to this host?",
  deepLinkHostWarning:
    "Confirm only if you recognize this host (previously saved hosts remain stored). Never link an untrusted URL.",
  qrHostWarning: "Confirm only if you recognize this host. Never link an untrusted URL.",
  hostNameLabel: "HOST NAME",
  endpointUrlLabel: "ENDPOINT URL",
  cannotReachHost: "Cannot reach SapBot host.",
  confirmLink: "Confirm Link",

  dockHub: "Hub",
  dockChat: "Chat",
  dockChannels: "Channels",
  dockScreen: "Screen",
  dockVpsScreen: "VPS Screen",
  dockMacScreen: "Mac Screen",
  dockSettings: "Settings",
  hostNotPaired: "Not Paired",
  hostVpsOnline: "VPS Online",
  hostMacOnline: "Mac Online",
  hostConnecting: "Connecting",
  hostDisconnected: "Disconnected",
  pendingApprovalA11y: "Agent Approval Required",
  pendingApprovalBanner: "Agent Approval Required ({count}) · Tap to open",

  copyCode: "Copy",
  copiedCode: "Copied",
  streamingCode: "Streaming...",
  codeBlockDefaultLang: "CODE",

  failedSubmitResponse: "Failed to submit response.",
  terminalPermissionPending: "Terminal Permission Pending · {toolName}",
  deny: "Deny",
  allow: "Allow",
  always: "Always",
  confirmationRequired: "Confirmation Required",
  apiKeyRequestBadge: "API KEY REQUEST",
  envLabel: "Env: {envVar}",
  pasteKeyPlaceholder: "Paste {keyName}...",
  agentQuestionBadge: "QUESTION FROM AGENT",
  typeAnswerPlaceholder: "Or type an answer...",
  skip: "Skip",
  pickOrTypeAnswerError: "Select an option or type an answer first, or tap Skip.",
  submit: "Submit",
  inputFormBadge: "INPUT FORM",
  yes: "Yes",
  no: "No",
  fieldRequiredError: "{label} is required.",
  connectServiceBadge: "CONNECT SERVICE",
  saveAndConnect: "Save & Connect",
  waitingBrowserLogin: "Waiting Browser Login...",
  signInBrowserOAuth: "Sign In with OAuth",
  orEnterTokenManually: "Or enter token manually",
  hideManualToken: "Hide Manual Token",
  bearerTokenLabel: "Bearer Token / API Key",
  saveToken: "Save Token",
  editOAuthAppConfig: "Edit OAuth App Config",
  hideOAuthConfig: "Hide OAuth Config",
  pasteCallbackPrompt: "Finish signing in via browser, or paste the callback URL below:",
  completeOAuthBtn: "Complete",
  enterClientIdFirst: "Enter OAuth Client ID first.",
  saveAndSignIn: "Save & Sign In",

  pinLockedPill: "PIN Locked",
  pinSecurityBadge: "SAPBOT SECURITY LOCK",
  enterAppPinTitle: "Enter App PIN",
  pinGateSubtitle: "Your companion session is protected by a local PIN.",
  reloadKeychain: "Retry Loading Keychain",
  pinRangePlaceholder: "4–12 character PIN",
  checking: "Checking...",
  unlock: "Unlock",
  resetting: "Resetting...",
  resetUnpairBtn: "Reset / Unpair",
  forgotPinHelp:
    "Forgot your PIN? You can reset the PIN & unpair on this device, then pair again from SapBot Desktop or VPS.",
  resetPairingAlertTitle: "Reset / Unpair Device?",
  resetPairingAlertMessage:
    "Your local App PIN will be removed and all host links on this device will be disconnected so you can pair again. Data on your Mac/VPS stays safe.",
  resetUnpairConfirm: "Reset & Unpair",
  resetPinFailed: "Failed to reset PIN and pairing.",
  pinReadKeychainFailed: "Failed to read PIN lock from device Keychain. Unlock your device and try again.",
  pinReadKeychainShortFailed: "Failed to read PIN lock from device Keychain.",
  pinCorruptError: "Stored device PIN lock data is corrupt and cannot be read.",
  pinInvalidFormatError: "Stored device PIN lock format is invalid.",
  pinLengthError: "App PIN must be between {min} and {max} characters.",
  pinLockedError: "Too many incorrect attempts. Try again in {seconds} seconds.",
  pinEmptyError: "Enter your App PIN.",
  pinWrongLockedError: "Incorrect App PIN. Locked for {seconds} seconds.",
  pinWrongError: "Incorrect App PIN.",

  voiceTriggerA11y: "Open Hey Sap Voice Assistant",
  voiceToolChecking: "Checking {target} findings...",
  voiceToolDelegating: "Delegating to {target}...",
  voiceToolCallingMcp: "Calling {target}...",
  voiceToolSearchingWeb: "Searching the web...",
  voiceToolRunning: "Running {name}...",
  voiceDefaultThinker: "Default Thinker",
  voiceTtsUnavailable: "Voice playback unavailable on mobile (configure ElevenLabs or OpenAI TTS).",
  voiceNoAgentReady: "No agent is ready to receive voice commands yet.",
  voiceSendFailed: "Failed to send voice command.",
  voiceEmptyRecording: "Recording is empty. Speak more clearly into the microphone.",
  voiceEmptyRecordingRetry: "Recording is empty. Please try speaking again.",
  voiceTranscribeFailed: "Failed to transcribe voice.",
  voiceNoSpeechDetected: "No speech detected.",
  voiceNoSpeechRetry: "No speech detected. Tap the microphone button to try again.",
  voiceMicPermissionRequired: "Microphone permission is required to talk to Hey Sap.",
  voiceMicStartFailed: "Failed to start microphone.",
  voiceWebHttpsRequired: "Voice recording requires the SapBot Mobile app or an HTTPS connection.",
  voiceMicDenied: "Microphone permission denied.",
  voiceStatusListening: "Listening... Speak now (tap again to send)",
  voiceStatusTranscribing: "Transcribing your voice...",
  voiceStatusThinking: "Thinking & coordinating...",
  voiceStatusSpeaking: "Speaking reply...",
  voiceStatusStandby: 'Standby On · Say "Hey Sap" or tap the mic',
  voiceStatusIdle: "Tap the microphone button to start speaking",
  voiceModeSuffix: "{name} · Voice Mode",
  voiceTitleFallback: "Hey Sap · Voice Mode",
  voiceStandbyOn: "Standby ON",
  voiceStandby: "Standby",
  voiceToggleStandbyA11y: "Toggle Hey Sap Standby Listening",
  voiceTypeTextA11y: "Type text command",
  voiceCloseModeA11y: "Close Voice Mode",
  voiceOpenFullChat: "Open Full Chat with {name}",
  voiceHintResearch: "What are the latest research findings?",
  voiceHintServerVps: "Check VPS server status and today's tasks.",
  voiceHintServerMac: "Check Mac server status and today's tasks.",
  voiceQuickInputPlaceholder: 'Quick message to "Hey Sap"...',
  voiceSendTextA11y: "Send text command to Hey Sap",
  voiceMute: "Mute",
  voiceStopSpeechA11y: "Stop voice playback",
  voiceTurnOffStandbyA11y: "Turn off standby",
  voiceFinishSpeakA11y: "Finish speaking & send",
  voiceStartSpeakA11y: "Start speaking",
  voiceCloseScreenA11y: "Close voice screen",
  voiceProcess: "Process",
  voiceSpeak: "Speak",
  voiceWakeCommandPrompt: "Hey Sap! Greet me briefly and ask what you can help me with right now.",

  pairReadyPill: "Ready to Pair",
  pairAddHostTitle: "Add SapBot Host",
  pairConnectTitle: "Connect to SapBot",
  pairSubtitle: "Sign in via VPS HTTPS server account or scan QR code for Local Mac mode",
  pairTabAccount: "Sign in with server address",
  pairTabQr: "Scan QR from SapBot",
  pairAdditionalSettingsShow: "Additional settings (backup URLs & device name)",
  pairAdditionalSettingsHide: "Hide additional settings",
  pairPendingTitle: "Waiting for Device Approval",
  pairPendingBody:
    'Device "{deviceName}" is waiting for approval from a primary device. Open Settings → Active Devices on the primary device and tap Approve, then tap Sign In again.',
  pairServerUrlLabel: "HTTPS DOMAIN / SERVER URL",
  pairCheckingServer: "Checking...",
  pairCheckServer: "Check Server",
  pairScanVpsQrBtn: "Scan QR",
  pairVpsQrPrefilledTitle: "VPS URL Filled from QR",
  pairVpsQrPrefilledBody:
    "Enter your Owner username & password to sign in. The QR code contains only the server address.",
  pairServerUrlError: "Enter an HTTPS domain or SapBot server URL first.",
  pairServerUnreachable: "Server is unreachable.",
  pairAccountLogin: "Sign In",
  pairAccountSetup: "Create Owner Account",
  pairModeVps: "VPS 24/7",
  pairModeMac: "Local Mac",
  pairAuthConfigured: "Account active",
  pairAuthUnconfigured: "Admin not set up",
  pairUsernameLabel: "USERNAME",
  pairPasswordLabel: "PASSWORD",
  pairPasswordMinSuffix: "(MIN. 8 CHARACTERS)",
  pairPasswordSetupPlaceholder: "Create a strong password",
  pairPasswordLoginPlaceholder: "Enter password",
  pairFallbackUrlsLabel: "BACKUP / FAILOVER URLS (OPTIONAL)",
  pairDeviceNameLabel: "THIS DEVICE NAME (OPTIONAL)",
  pairDeviceIosPlaceholder: "Primary iPhone",
  pairDeviceOtherPlaceholder: "Mobile Device",
  pairSubmitSetup: "Create Owner Account & Sign In",
  pairSubmitLogin: "Sign In to Server",
  pairFillRequiredFields: "Enter Server URL, Username, and Password first.",
  pairLoginFailed: "Failed to sign in to SapBot server.",
  pairValidHostUrlError: "Enter a valid host URL first.",
  pairCameraPermissionError: "Camera permission is required to scan a SapBot QR code.",
  pairInvalidQrError: "Scanned QR code is not a valid SapBot pairing link or server URL.",
  pairScannerA11y: "QR pairing scanner area",
  pairScanActiveMsg: "Point camera at SapBot Desktop QR code...",
  pairScanIdleMsg: "Tap scanner box to scan VPS Server URL or Mac Pairing QR",
  pairCancelScan: "Cancel Scan",
  pairDirectConnectTitle: "Direct Wi-Fi LAN / Tailscale Connection",
  pairDirectConnectSub: "Copy URL & token from SapBot Desktop → Settings → Pair Phone",
  pairCloseQrCamera: "Close QR Camera",
  pairStartQrScan: "Scan Pairing QR",
  pairManualLinkBtn: "Or Enter URL & Token Manually",
  pairManualTitle: "Manual Mac / VPS Host Login",
  pairManualCloseA11y: "Close manual entry",
  pairManualHostUrlLabel: "Mac / VPS Host URL",
  pairManualTokenLabel: "Bearer Token",
  pairManualTokenPlaceholder: "Paste token from Pair Phone",
  pairConnectToHostBtn: "Connect to Host",
  pairIosAtsWarning:
    "iOS Note: App Transport Security may block unencrypted HTTP on VPN/CGNAT addresses (100.64.x.x). Prefer HTTPS (reverse proxy / TLS tunnel) or local Wi-Fi LAN.",
  pairSwitchToLoginBtn: "Switch to Sign In Mode",
  pairSwitchToSetupBtn: "Switch to Initial Setup Mode",
  pairSetupBootstrapTitle: "First-Time VPS Owner Setup",
  pairSetupBootstrapBody:
    "You can create the Owner account in SapBot Desktop Mac (Settings → Pair Phone), or initialize it directly here by pasting your VPS Bootstrap Pairing Token.",
  pairBootstrapTokenLabel: "VPS BOOTSTRAP PAIRING TOKEN",
  pairBootstrapTokenPlaceholder: "Paste pairing token from SapBot VPS / --print-pairing",
  shellReconnectHostAction: "Sign In Again",
  shellSignOutHostAction: "Disconnect",

  settingsUnpairConfirmTitle: "Unpair Device?",
  settingsUnpairConfirmMsg:
    "This device will be disconnected from {hostName}. You will need to scan a QR code or re-enter a token to reconnect.",
  settingsUnpairConfirmAction: "Unpair",
  settingsPartialLoadError: "Some host settings failed to load.",
  settingsSavedHostsEyebrow: "SAVED HOSTS ({count})",
  settingsAddHostBtn: "+ Add Host",
  settingsActiveBadge: "Active",
  settingsDeleteHostA11y: "Remove host {name}",
  settingsConnEyebrow: "SERVER CONNECTION & ROUTES",
  settingsVpsDomainBadge: "VPS / Domain",
  settingsLocalMacBadge: "Local Mac",
  settingsLatencyStatus: "Latency Status",
  settingsConnectedEncrypted: "Connected · Encrypted",
  settingsReloadHostStatusA11y: "Reload host status",
  settingsRouteModeLabel: "Route Failover Mode",
  settingsRouteModeAuto: "Auto Failover",
  settingsRouteModePinned: "Pinned",
  settingsRouteAutoNotice: "Auto failover enabled: switches to the fastest route when disconnected.",
  settingsRoutePinnedNotice: "Route pinned to primary URL.",
  settingsPrimaryUrlLabel: "Primary URL",
  settingsFallbackUrlLabel: "Backup URLs (comma-separated)",
  settingsTestingRoutes: "Testing Routes...",
  settingsSaveTestRoutes: "Save & Test Routes",
  settingsInvalidPrimaryUrl:
    "Invalid primary URL. Example: https://sapbot.mydomain.com, https://mac.tailnet.ts.net, or http://192.168.1.50:4820",
  settingsRoutePrimaryFailed: "New primary route is unreachable ({error}). Active URL remains unchanged.",
  settingsRoutePrimaryOk: "Primary route reachable ({latencyMs} ms) & saved.",
  settingsAllRoutesFailed: "All new routes are unreachable. Current active URL unchanged.",
  settingsRouteSwitched: "Primary route unresponsive · Saved & switched to {url}",
  settingsRouteTestedOk: "Tested & saved · Using {url}",
  settingsRouteTestError: "Failed to test connection routes.",
  settingsRouteFailLabel: "Failed",
  settingsDevicesEyebrow: "ACTIVE DEVICES & LOGIN SESSIONS",
  settingsRequireNewDeviceApproval: "Require New Device Approval",
  settingsRequireNewDeviceSub: "Logins from new devices wait for approval from an active device",
  settingsPolicyAdminPinPlaceholder: "Remote Admin PIN (from Mac/VPS)",
  settingsApplyPolicy: "Apply Policy",
  settingsLoadingDevices: "Loading device sessions...",
  settingsNoDeviceSessions: "No device login sessions yet (connected via pairing token).",
  settingsStatusPending: "Pending",
  settingsStatusRevoked: "Revoked",
  settingsStatusActive: "Active",
  settingsCurrentDeviceSuffix: " (This Device)",
  settingsApprove: "Approve",
  settingsSignOutDevice: "Sign Out Device",
  settingsRevoke: "Revoke",
  settingsDeviceLoadFailed: "Failed to load device list.",
  settingsPolicyEnabled: "New device approval enabled.",
  settingsPolicyDisabled: "New device approval disabled.",
  settingsPolicyFailed: "Failed to update device policy.",
  settingsPolicyNeedPin: "Enter Remote Admin PIN to update new device approval policy.",
  settingsDeviceApproved: 'Device "{name}" approved.',
  settingsDeviceApproveFailed: "Failed to approve device.",
  settingsDeviceRevoked: 'Access for device "{name}" revoked.',
  settingsDeviceRevokeFailed: "Failed to revoke device.",
  settingsDeviceNeedPin: "Enter Remote Admin PIN to approve or revoke device access.",
  settingsConfirmAdminPinBtn: "Confirm PIN",
  settingsHostVersionLabel: "Host Version",
  settingsPreferencesEyebrow: "PREFERENCES & SECURITY",
  settingsLanguageTitle: "App Language",
  settingsLanguageSubtitle: "Choose SapBot Mobile interface language",
  settingsLanguageId: "Indonesia",
  settingsLanguageEn: "English",
  settingsThemeTitle: "Dark Horizon Matte Theme",
  settingsThemeSubtitle: "Switch between dark, light, or follow device system appearance",
  settingsThemeA11y: "Enable dark Horizon theme",
  settingsThemeSystem: "System",
  settingsThemeDark: "Dark",
  settingsThemeLight: "Light",
  settingsThemeSaveFailed: "Theme applied, but saving or syncing failed. Select it again to retry.",
  settingsAppPinTitle: "App PIN Lock",
  settingsAppPinEnabledSub: "Enabled · Toggle switch to manage or disable PIN",
  settingsAppPinDisabledSub: "Disabled · Tap to set a PIN",
  settingsAppPinPromptCurrent: "Enter current PIN to change or disable PIN lock.",
  settingsAppPinCurrentPlaceholder: "Current App PIN",
  settingsAppPinNewPlaceholder: "New PIN (4–12 characters)",
  settingsAppPinCreatePlaceholder: "Create New PIN (4–12 characters)",
  settingsAppPinConfirmPlaceholder: "Confirm App PIN",
  settingsAppPinUpdateBtn: "Update PIN",
  settingsAppPinEnableBtn: "Enable PIN",
  settingsAppPinDisableBtn: "Disable",
  settingsAppPinLockBtn: "Lock",
  settingsAppPinLengthError: "PIN must be between 4 and 12 digits or characters.",
  settingsAppPinMismatchError: "New PIN and confirmation do not match.",
  settingsAppPinUpdated: "App PIN updated.",
  settingsAppPinEnabled: "App PIN lock enabled.",
  settingsAppPinSaveFailed: "Failed to save App PIN.",
  settingsAppPinDisabled: "App PIN lock disabled.",
  settingsAppPinDisableFailed: "Failed to disable PIN.",
  settingsRdHostTitle: "Host Remote Desktop",
  settingsRdMacTitle: "Mac Remote Desktop",
  settingsRdEnabledSub: "Enabled · Turn off here to stop remote control",
  settingsRdDisabledVpsSub: "Disabled · Enable with Admin PIN (or from VPS host/container)",
  settingsRdDisabledMacSub: "Disabled · Tap to enable with Remote Admin PIN",
  settingsRdEnableBtn: "Enable Remote Desktop",
  settingsRdEnablingBtn: "Enabling...",
  settingsRdDisabledNotice: "Remote Desktop disabled.",
  settingsRdDisableFailed: "Failed to disable Remote Desktop.",
  settingsRdNeedPinNotice: "Enter Remote Admin PIN to enable Remote Desktop.",
  settingsRdEnabledNotice: "Remote Desktop enabled.",
  settingsRdEnableFailed: "Failed to enable Remote Desktop.",
  settingsBotStyleEyebrow: "BOT SHAPE, COLOR & AI CONFIG",
  settingsDefaultShapePrefix: "Default: {shape}",
  settingsNoAgents: "No agents connected on this host yet.",
  settingsBotShapeA11y: "Bot shape {label}",
  settingsBotColorA11y: "Select bot color {hex}",
  settingsProviderModelLabel: "AI Provider & Model ({provider} · {shown}/{total}{live})",
  settingsRefreshLive: "Refresh Live",
  settingsRefreshing: "Refreshing...",
  settingsSearchModelPlaceholder: "Search {provider} models (e.g. hydrogen, 5.5, gemini)...",
  settingsNoModelMatch: 'No models match "{query}".',
  settingsCustomModelIdPlaceholder: "Model ID (e.g. gemini-4-hydrogen-high / gpt-5.4)",
  settingsSystemPromptLabel: "System Instructions ({name})",
  settingsSystemPromptPlaceholder: "Add custom instructions for this agent...",
  settingsPrivilegedAgentPinPrompt:
    "Enter Remote Admin PIN to update instructions/provider for this privileged agent:",
  settingsSaveWithPin: "Save with PIN",
  settingsSaveModelPromptBtn: "Save Model & Instructions",
  settingsFullAccessPromptNeedPin:
    "This agent uses Full Access mode. Enter Remote Admin PIN to edit system instructions.",
  settingsPrivilegedProviderNeedPin: "Switching to a custom/ACP provider requires Remote Admin PIN.",
  settingsAgentConfigSaved: "Saved model & instructions for {name}.",
  settingsAgentConfigFailed: "Failed to save agent configuration.",
  settingsAgentPinRequired403: "Remote Admin PIN required to save privileged changes for this agent.",
  settingsShapeUpdatedAgent: "Updated {name} & default shape to {shape}.",
  settingsShapeUpdatedDefault: "Updated default bot shape to {shape}.",
  settingsShapeUpdateFailed: "Failed to update bot shape.",
  settingsSelectAgentFirstForColor: "Create or select an agent first to apply a color.",
  settingsColorUpdated: "Updated color for {name}.",
  settingsColorUpdateFailed: "Failed to update bot color.",
  settingsRefreshModelsFailed: "Failed to refresh model list.",
  settingsProviderLiveTag: "Live",
  settingsProviderCatalogTag: "Catalog",
  settingsTelemetryVpsEyebrow: "VPS TELEMETRY & POLICY",
  settingsTelemetryMacEyebrow: "MAC TELEMETRY & POLICY",
  settingsCpuLoadSub: "CPU Load ({cores} cores)",
  settingsRamSub: "RAM ({used}/{total} GB)",
  settingsLoadingVpsTelemetry: "Loading VPS telemetry...",
  settingsLoadingMacTelemetry: "Loading Mac telemetry...",
  settingsRemoteAdminPinVps: "Remote Admin PIN (VPS)",
  settingsRemoteAdminPinMac: "Remote Admin PIN (Mac)",
  settingsRemoteAdminPinVpsSub: "For creating/elevating agent permissions, Remote Desktop, and VPS policies",
  settingsRemoteAdminPinMacSub:
    "For creating/elevating agent permissions, Remote Desktop, and Mac policies from phone",
  settingsCheckingBadge: "Checking...",
  settingsConfiguredBadge: "Configured",
  settingsUnsetBadge: "Not Set",
  settingsManagePin: "Manage PIN",
  settingsCurrentRemotePinPlaceholder: "Current Remote Admin PIN",
  settingsOwnerPasswordVpsPlaceholder: "VPS owner password (optional with master token)",
  settingsOwnerPasswordMacPlaceholder: "Owner password (optional with QR/master token)",
  settingsNewRemotePinPlaceholder: "New Remote Admin PIN (4–32 characters)",
  settingsUpdateAdminPinBtn: "Update Admin PIN",
  settingsEnableAdminPinBtn: "Enable Admin PIN",
  settingsClearAdminPinBtn: "Remove Admin PIN",
  settingsRemotePinLengthError: "Remote Admin PIN must be 4–32 characters.",
  settingsRemotePinNeedCurrentUpdate: "Enter current Remote Admin PIN to update.",
  settingsRemotePinNeedCurrentClear: "Enter current Remote Admin PIN to remove it.",
  settingsRemotePinUpdated: "{host} Remote Admin PIN updated.",
  settingsRemotePinEnabled: "{host} Remote Admin PIN enabled.",
  settingsRemotePinCleared: "{host} Remote Admin PIN removed.",
  settingsRemotePinSaveFailed: "Failed to save Remote Admin PIN.",
  settingsRemotePinClearFailed: "Failed to remove Remote Admin PIN.",
  settingsHostActionApprovalVps: "Host Action Approval",
  settingsHostActionApprovalMac: "Mac Action Approval",
  settingsApprovalRequiredSub: "Required · Tap to switch to Direct mode (requires Admin PIN)",
  settingsApprovalDirectSub: "Direct · Tap to require host approval (requires Admin PIN)",
  settingsApprovalNeedPinNotice: "Enter Remote Admin PIN to change Remote Control approval policy.",
  settingsApprovalRequiredNotice: "Remote Control approval is now required.",
  settingsApprovalDirectNotice: "Remote Control switched to Direct mode (with Admin PIN).",
  settingsApprovalFailed: "Failed to update approval policy.",
  settingsVoiceEyebrow: "VOICE & HANDS-FREE SETTINGS",
  settingsVoiceAutoSpeakTitle: "Auto-Speak Replies (<spoken>)",
  settingsVoiceAutoSpeakSub: "Automatically play voice summary while app is active",
  settingsVoiceWakeTitle: 'Hands-Free Wake Mode ("Hey Sap")',
  settingsVoiceWakeSub: "Voice assistant standby while using headset/AirPods",
  settingsVoiceCoordinatorTitle: "Voice Coordinator Agent",
  settingsVoiceCoordinatorSub: "Choose which agent handles voice calls and hands-free commands",
  settingsVoiceCoordinatorAuto: "Auto (Default)",
  settingsSpeechEngineTitle: "Speech Synthesis Engine (TTS)",
  settingsSpeechEngineSub: "Local host voice or ElevenLabs Cloud for phone & VPS playback",
  settingsSpeechLocalLabel: "macOS Local Voice (Damayanti / Samantha)",
  settingsSpeechLocalVpsLabel: "Host Local / OpenAI TTS Fallback",
  settingsSpeechCloudLabel: "ElevenLabs Flash v2.5 (Cloud)",
  settingsSpeechVoiceIdTitle: "Indonesian Voice",
  settingsSpeechVoiceEnTitle: "English Voice",
  settingsSpeechSpeedTitle: "Speech Speed",
  settingsTranscriptionEyebrow: "TRANSCRIPTION & VOICE",
  settingsPrimaryTranscriptionTitle: "Primary Transcription",
  settingsPrimaryTranscriptionSub: "Choose Whisper / Cloud dictation model",
  settingsWaveformTitle: "Voice Waveform",
  settingsWaveformSub: "Reactive visual effect while recording and replying",
  settingsVoicePreviewTitle: "Voice Waveform Preview",
  settingsVoicePreviewBadge: "● Active",
  settingsUsageEyebrow: "AI USAGE & LIVE QUOTA",
  settingsUsageRefresh: "Refresh",
  settingsUsageChecking: "Checking...",
  settingsUsageTurnsSummary: "{turns} turns across all providers",
  settingsUsageQuotaFallback: "Quota",
  settingsUsageRemaining: "{pct}% left",
  settingsUnpairBtn: "Sign Out & Unpair Device",
  settingsUnpairingBtn: "Signing Out...",

  rdPointerClick: "Click",
  rdPointerDoubleClick: "2x Click",
  rdPointerRightClick: "Right Click",
  rdPointerMove: "Move",
  rdPointerScrollUp: "Scroll Up",
  rdPointerScrollDown: "Scroll Down",
  rdSessionRefreshedAuto: "Session refreshed automatically...",
  rdFailedStartSession: "Failed to start remote desktop session.",
  rdFailedSendInput: "Failed to send Remote Desktop input.",
  rdFailedSwitchDisplay: "Failed to switch Remote Desktop display.",
  rdSwitchingToVps: "Switching to VPS screen...",
  rdSwitchingToMac: "Switching to Mac screen...",
  rdSwitchedToApp: "Switched to {app}",
  rdClipboardVpsLoaded: "VPS clipboard loaded.",
  rdClipboardMacLoaded: "Mac clipboard loaded.",
  rdKillSwitchReason: "Emergency 1-Tap Kill-Switch from SapBot Mobile",
  rdMacNodeDisconnected: "Mac Node disconnected (Kill-Switch).",
  rdMacNodeDisconnectFailed: "Failed to disconnect Mac Node.",
  rdKillSwitchTitle: "Disconnect Mac Node Now?",
  rdKillSwitchMessage:
    "The Mac Node relay session to VPS will stop immediately (Kill-Switch). You will need to re-enable it from Mac to reconnect.",
  rdKillSwitchConfirm: "Disconnect Now",
  rdStreamActive: "Live",
  rdConnectingHostStream: "Connecting to host screen stream...",
  rdConnectingMacStream: "Connecting to Mac screen stream...",
  rdEnterPin: "Enter PIN",
  rdVpsDisabledTitle: "VPS Virtual Display Not Active",
  rdMacDisabledTitle: "Remote Desktop Disabled on Mac",
  rdVpsDisabledDesc:
    "This VPS is running without an Xvfb virtual display (`runner` target) or Remote Desktop is off. If using `runner-desktop`, enable it with Remote Admin PIN below.",
  rdMacNotConnectedDesc: "VPS server is not connected to Mac Node, or Mac Node mode is Off.",
  rdMacDisabledDesc:
    "Enable Mac Remote Desktop directly here with Remote Admin PIN, or via Settings in SapBot Desktop Mac.",
  rdPinPlaceholderStored: "Remote Admin PIN (leave blank to use saved PIN)",
  rdPinPlaceholderRange: "Remote Admin PIN (4–32 characters)",
  rdEnabledAck: "Remote Desktop enabled.",
  rdEnableFailed: "Failed to enable Remote Desktop.",
  rdCheckAgain: "Check Again",
  rdMainDisplayFallback: "Main Display",
  rdVirtualVpsDisplayTag: "VPS Virtual Display",
  rdKillNodeBtn: "Kill Node",
  rdFullscreenBtn: "Full",
  rdFullscreenA11y: "Open fullscreen",
  rdLockedBtn: "Locked",
  rdLockBtn: "Lock",
  rdUnlockScreenA11y: "Unlock screen",
  rdLockScreenA11y: "Lock screen for trackpad",
  rdDisplayAndFpsBtn: "Display & FPS",
  rdPinConfiguredBtn: "PIN ✓",
  rdPinBtn: "PIN",
  rdReconnectStreamA11y: "Reconnect screen stream",
  rdScreenPreviewA11y: "{target} screen preview, tap to click",
  rdWaitingVpsFrame: "Waiting for VPS screen frame...",
  rdWaitingMacFrame: "Waiting for Mac screen frame...",
  rdDragActiveBtn: "Drag: On",
  rdDragModeBtn: "Drag Mode",
  rdDragDisableA11y: "Disable drag mode",
  rdDragEnableA11y: "Enable drag mode",
  rdScreenLockedBadge: "Screen Locked",
  rdTrackpadTitle: "{target} Trackpad",
  rdTrackpadSubDrag: "Drag mode active · touch & drag to move windows/files on {target}",
  rdTrackpadSubLocked: "App scroll locked · finger gestures control {target}",
  rdTrackpadSubDefault: "1-finger move · 2-finger scroll (vertical/horizontal) · tap to click",
  rdAppsAction: "Apps",
  rdKeyboardAction: "Keyboard",
  rdShortcutsAction: "Shortcuts",
  rdDisplaySheetTitle: "Display & Cursor Settings",
  rdScreenSourceLabel: "Screen Source",
  rdTapModeLabel: "Screen Tap Mode",
  rdVpsMonitorLabel: "VPS Monitor",
  rdChooseMonitorLabel: "Select Monitor",
  rdFrameRateLabel: "Stream Frame Rate",
  rdAppsSheetTitle: "{target} Apps & Windows",
  rdActiveWindowPrefix: "Active window: {title}",
  rdRunningAppsLabel: "Running Apps",
  rdAppStatusActive: "Active",
  rdAppStatusSwitch: "Switch",
  rdLoadingAppsMsg: "Fetching running apps from {target}...",
  rdNoAppsLoadedMsg: "App list not loaded yet. Tap Refresh or pick a quick launch app below.",
  rdQuickLaunchLabel: "Quick Launch",
  rdOpenOtherAppLabel: "Open Another App",
  rdLinuxAppPlaceholder: "Linux app name (e.g. chromium, code, xterm)...",
  rdMacAppPlaceholder: "Mac app name (e.g. Slack, Xcode)...",
  rdKeyboardSheetTitle: "{target} Keyboard & Clipboard",
  rdTypeOrPasteLabel: "Type or Paste to {target} (Unicode/Multiline supported)",
  rdTypeToTargetPlaceholder: "Type text to send to {target}...",
  rdTypeBtn: "Type",
  rdPasteBtn: "Paste",
  rdNavShortcutsLabel: "{target} Navigation & Shortcuts",
  rdClipboardSyncLabel: "{target} Clipboard Sync",
  rdClipboardPlaceholder: "Clipboard contents...",
  rdGetFromTarget: "Get from {target}",
  rdSendToTarget: "Send to {target}",
  rdFsSubPan: "1-finger pan",
  rdFsSubPinch: "Tap & pinch to zoom",
  rdFsSubTrackpad: "Trackpad Mode",
  rdFsReadBtn: "Read",
  rdFsReadA11y: "Fit zoom for reading",
  rdFsTouchLabel: "Touch",
  rdFsTrackpadLabel: "Trackpad",
  rdFsRotateBtn: "Rotate",
  rdFsRotateA11y: "Rotate display 90 degrees",
  rdFsDragActive: "Drag ✓",
  rdFsDrag: "Drag",
  rdFsHideBtn: "Hide",
  rdFsHideA11y: "Hide fullscreen toolbar",
  rdFsShowBarA11y: "Show fullscreen toolbar",
  rdFsOpenOtherAppPlaceholder: "Open another app...",
  rdFsTypeOrPastePlaceholder: "Type or paste text to {target}...",
  rdFsScrollUp: "▲ Scroll",
  rdFsScrollDown: "▼ Scroll",
  rdFsResetZoom: "Reset 1x",
  rdAdminPinSheetTitle: "Remote Desktop Admin PIN",
  rdAdminPinDefaultNote: "Host requires Remote Admin PIN to enable screen streaming and input control.",
  rdAdminPinInputPlaceholder: "Enter Host Remote Admin PIN...",
  rdClearPinBtn: "Clear PIN",
  rdConnectBtn: "Connect",

  chatAgentNotFoundTitle: "Agent not found",
  chatAgentNotFoundSub: "This bot may have been deleted or the route ID is no longer valid.",
  chatBackToHub: "Back to Hub",
  chatLoadError: "Failed to load conversation.",
  chatLoadThreadError: "Failed to load thread.",
  chatLoadEarlierError: "Failed to load earlier messages.",
  chatSearchFailed: "Message search failed.",
  chatOpenMsgFailed: "Failed to open message.",
  chatRenameThreadFailed: "Failed to rename thread.",
  chatDeleteThreadFailed: "Failed to delete thread.",
  chatCreateThreadFailed: "Failed to create new thread.",
  chatAttachedFilesPrompt: "[Attached {count} file(s)]",
  chatSendFailed: "Failed to send message.",
  chatStageAttachFailed: "Failed to stage attachment.",
  chatPhotoPermRequired: "Photo library permission is required to attach images.",
  chatCannotReadImage: "Unable to read the selected image.",
  chatImageTooLarge: "Image size exceeds the 8.5 MB limit.",
  chatAttachPhotoFailed: "Failed to attach photo.",
  chatFileTooLarge: "File size exceeds the 8.5 MB limit.",
  chatUploadFileFailed: "Failed to upload file.",
  chatAttachDocFailed: "Failed to attach document.",
  chatEmptyTextFile: "(Empty text file)",
  chatPreviewLoadFailed: "Failed to load file preview.",
  chatDownloadHttpError: "HTTP {status} while downloading file.",
  chatBrowserDownloadUnavailable: "Browser download unavailable.",
  chatDownloadingFile: "Downloading {name}...",
  chatDownloadFailed: "Failed to download file.",
  chatVoiceEmpty: "Voice recording is empty. Speak more clearly or closer to the microphone.",
  chatTranscribeFailed: "Voice transcription failed.",
  chatMicPermDictation: "Microphone permission is required for voice dictation.",
  chatDictationStartFailed: "Failed to start voice recording.",
  chatWebRecordUnsupported: "Voice recording is only supported in the Mobile App, HTTPS Web, or Desktop.",
  chatVoiceEmptyRetry: "Voice recording is empty. Try dictating again.",
  chatMicDenied: "Microphone permission denied.",
  chatCompactFailed: "Failed to compact thread.",
  chatUpdateAgentFailed: "Failed to update agent setting.",
  chatElevateFullAccessLabel: "Elevate permission mode to Full Access",
  chatUpdatePermModeFailed: "Failed to update permission mode.",
  chatEnableComputerUseLabel: "Enable Computer Use (screen & input control)",
  chatDisableComputerUseFailed: "Failed to disable Computer Use.",
  chatAdminPinRejected: "Remote Admin PIN rejected.",
  chatRefreshModelsFailed: "Failed to refresh model list.",
  chatDefaultModel: "Default Model",
  chatCopiedNotice: "Text copied to clipboard.",
  chatTtsUnavailable: "Voice playback unavailable on mobile (configure ElevenLabs or OpenAI TTS).",
  chatSpeakFailed: "Failed to read message aloud.",
  chatNoMsgToCopy: "No messages to copy yet.",
  chatCopyFailed: "Failed to copy text.",
  chatStartBeforeBranch: "Start a conversation first before branching a thread.",
  chatBranchFailed: "Failed to branch thread.",
  chatSearchBtn: "Search",
  chatSearchA11y: "Search messages",
  chatModelBtn: "Model",
  chatModelA11y: "Choose model and agent permissions",
  chatCompactBtn: "Compact",
  chatCompactA11y: "Compact thread",
  chatMainThreadFallback: "Main Thread",
  chatNewThreadBtn: "+ Thread",
  chatNewThreadA11y: "Create new thread",
  chatLoadEarlierLoading: "Loading earlier messages...",
  chatLoadEarlierBtn: "Load earlier messages",
  chatLoadingMessages: "Loading messages...",
  chatEmptyTitle: "Start chatting with {name}",
  chatEmptySub: "Send a prompt, attach a file or photo, or type `/` to pick a quick template.",
  chatHideReasoning: "Hide Reasoning ▾",
  chatShowReasoning: "Show Reasoning ▸",
  chatToolRunning: "Running",
  chatToolError: "Failed",
  chatToolDone: "Done",
  chatWritingResponse: "Writing response...",
  chatBlockTitlePrefix: "View · {title}",
  chatBlockTapPreview: "Tap to preview details",
  chatPinned: "Pinned",
  chatPin: "Pin",
  chatStopSpeak: "Stop",
  chatSpeak: "Speak",
  chatJumpToBottom: "Latest",
  chatJumpToBottomA11y: "Jump to latest message",
  chatQueueLabel: "Queue ({count})",
  chatSteerBtn: "Prioritize",
  chatSteerFailed: "Failed to prioritize.",
  chatCancelQueueFailed: "Failed to cancel.",
  chatDictatingTitle: "Listening · ID/EN Auto",
  chatProcessingVoiceTitle: "Transcribing voice to text...",
  chatUseVoiceBtn: "✓ Use Voice",
  chatAttachA11y: "Attach file or photo",
  chatDictateA11y: "Voice dictation",
  chatComposerPlaceholder: "Message {name}...",
  chatStopAgentBtn: "Stop",
  chatStopAgentFailed: "Failed to stop run.",
  chatSendPromptA11y: "Send message",
  chatModelPickerTitle: "Select Provider, Model & Thread Actions",
  chatProviderSection: "Provider",
  chatDefaultModelMeta: "Default model",
  chatActiveModelSection: "Active Model ({shown}/{total}{live})",
  chatNewBadge: "New",
  chatCustomModelPlaceholder: "Or enter custom model ID...",
  chatProviderAccountsSection: "Provider Accounts ({count})",
  chatReasoningEffortSection: "Reasoning Effort",
  chatPermissionModeSection: "Permission Mode",
  chatPermWorkspaceOnly: "Workspace Only",
  chatPermAsk: "Ask Approval",
  chatPermFullAccess: "Full Access (PIN)",
  chatPermTurbo: "Turbo Mode (PIN)",
  chatComputerUseSection: "Computer Use ({host} Screen & Input)",
  chatComputerUseActive: "Enabled (Tap to Disable)",
  chatComputerUseInactive: "Disabled (Tap to Enable · PIN)",
  chatAdminPinRequiredTitle: "Remote Admin PIN Required",
  chatAdminPinUnsetVps:
    "Remote Admin PIN is not set on VPS Host. Set it first in Settings → Remote Admin PIN (VPS).",
  chatAdminPinUnsetMac:
    "Remote Admin PIN is not set on Mac Host. Set it first in SapBot Desktop → Settings → Pair Phone.",
  chatAdminPinPlaceholder: "Enter {host} Remote Admin PIN",
  chatVerifying: "Verifying...",
  chatAuthorize: "Authorize",
  chatQuickActionsSection: "Quick Thread Actions",
  chatAttachFileTile: "Attach File",
  chatCopyTextTile: "Copy Text",
  chatShareCopyTile: "Share / Copy",
  chatBranchThreadTile: "Branch Thread",
  chatAttachModalTitle: "Attach File, Photo, or Text",
  chatPickPhotoBtn: "Choose Photo",
  chatPickFileBtn: "Choose File",
  chatOrAttachNoteSection: "Or attach a note / code snippet",
  chatNoteNamePlaceholder: "note.txt",
  chatNoteBodyPlaceholder: "Paste text or code...",
  chatPreparing: "Preparing...",
  chatStageAttachmentBtn: "Stage Attachment",
  chatContextModalTitle: "Message Actions",
  chatUnpinMsg: "Unpin Message",
  chatPinMsg: "Pin Message",
  chatBranchFromHere: "Branch Thread from Here",
  chatEditMsgBtn: "Edit in Composer",
  chatRetryMsgBtn: "Retry Response",
  chatResendMsgBtn: "Resend This Message",
  chatCopyMsgText: "Copy Message Text",
  chatShareCopyMsgText: "Share / Copy Text",
  chatStopReading: "Stop Reading",
  chatReadOnPhone: "Read Aloud on Phone",
  chatPlayOnMacSpeaker: "Play on Mac Speaker",
  chatDeleteMsgTitle: "Delete Message?",
  chatDeleteMsgConfirm: "This message will be permanently deleted from the thread.",
  chatDeleteMsgBtn: "Delete Message from Thread",
  chatToolNoOutput: "No output yet.",
  chatBlockPreviewTab: "Preview",
  chatBlockHtmlSourceTab: "HTML Source",
  chatHtmlNoText: "(Visual HTML content with no extractable text)",
  chatSearchModalTitle: "Search Message History",
  chatSearchPlaceholder: "Search conversation keywords...",
  chatSearchEmptyNoMatch: "No matching messages.",
  chatSearchEmptyPrompt: "Enter keywords and tap Search.",
  chatYouLabel: "You",
  chatAgentFallback: "Agent",
  chatManageThreadTitle: "Manage Thread",
  chatThreadTitleSection: "Thread Title",
  chatThreadTitlePlaceholder: "Thread title...",
  chatSaveThreadTitleBtn: "Save Thread Title",
  chatDeleteThreadTitle: "Delete Thread?",
  chatDeleteThreadConfirm: 'Thread "{title}" and all its messages will be permanently deleted.',
  chatDeleteThreadBtn: "Delete This Thread",
  chatFilePreviewDefaultTitle: "File Preview",
  chatLoadingFileContent: "Loading file content...",
  chatBinaryFileTitle: "Binary / Document File",
  chatBinaryFileType: "File type: {type}",
  chatBinaryFileDesc:
    "Text preview is unavailable for this file, but you can download or open it in another app on your device.",
  chatDownloadingBtn: "Downloading...",
  chatDownloadBtn: "Download File",
  chatDownloadShareBtn: "Download / Share File",
  chatTruncatedNotice: "Showing partial file content (truncated).",
  chatMarkdownViewRendered: "Formatted",
  chatMarkdownViewRaw: "Raw Text",
  chatVideoOpenBtn: "Play / Open Video",
  chatVideoReloadBtn: "Reload Video",
  chatVideoStalledNotice: "Video stream interrupted. Reload or download.",
  chatVideoUnsupportedCodec: "Codec or format unsupported inline. Use Download / Open Video.",
  chatVideoLoading: "Loading video...",
  mcpGitHubBrowserConnected: "GitHub connected via browser!",
  mcpGitHubOAuthCancelled: "GitHub sign-in was cancelled or failed.",
  mcpOpeningOAuthBrowser: "Opening browser sign-in for {name}...",
  mcpOAuthConnectedSuccess: "{name} connected via Browser OAuth!",
  mcpOAuthSignInFailed: "OAuth sign-in failed.",
  mcpOAuthTimeout: "Browser sign-in timed out.",
  mcpPresetSyncReady: "{name} is ready to sync.",
  mcpConnectFailed: "Failed to connect MCP.",
  mcpGitHubStartFailed: "Failed to start GitHub sign-in.",
  mcpBwEnterPasswordFirst: "Enter your Bitwarden master password first.",
  mcpBwUnlockedCount: "Bitwarden unlocked ({count} item(s)).",

  hubTabAgents: "Agents",
  hubTabChannels: "Channels",
  hubTabRoutines: "Routines",
  hubTabWorkflows: "Workflows",
  hubUsageQueueTitle: "{host} USAGE & QUEUE",
  hubPendingApprovals: "{count} Approval(s) Pending",
  hubAgentsReady: "{count} Agents Ready",
  hubRemainingQuota: "{pct}% left",
  hubPinnedSection: "PINNED",
  hubGroupChannelsSection: "GROUP CHANNELS (NO #)",
  hubActiveBotsCount: "{count} active bots",
  hubAllAgentsSection: "ALL AGENTS ({count})",
  hubNewBotBtn: "New Bot",
  hubNoAgentsTitle: "No agents yet",
  hubNoAgentsSub: "Tap + New Bot or create an agent in SapBot Desktop.",
  hubAgentStatusRunning: "Running",
  hubAgentStatusError: "Error",
  hubAgentStatusIdle: "Ready",
  hubChannelsSection: "GROUP CHANNELS & RELAY STATUS",
  hubCreateChannelBtn: "Create Channel",
  hubNoChannelsTitle: "No group channels yet",
  hubNoChannelsSub: "Tap + Create Channel or create one from SapBot Desktop.",
  hubShowAllMessages: "Show all {count} messages",
  hubNoChannelMessages: "No messages in this channel yet.",
  hubChannelInputPlaceholder: "Send a message or @Agent...",
  hubRoutinesSection: "{host} SCHEDULED ROUTINES",
  hubNoRoutinesTitle: "No routines yet",
  hubNoRoutinesSub: "Create cron/interval routines in SapBot Desktop.",
  hubRoutinesAttentionBanner:
    "Attention: {failing} failing routine(s) · {workflows} interrupted/failed workflow(s) · {waits} open wait(s) · {deliveries} pending/failed deliver(ies)",
  hubEveryMinutes: "Every {minutes}m",
  hubRoutinePaused: "Paused",
  hubRunBtn: "Run",
  hubRunningBtn: "Running...",
  hubWorkflowsSection: "MOBILE DAG WORKFLOWS",
  hubNoWorkflowsTitle: "No DAG workflows yet",
  hubNoWorkflowsSub: "Create multi-agent workflows in SapBot Desktop.",
  hubWorkflowNodesCount: "{count} nodes",
  hubWorkflowInputPlaceholder: "Optional workflow input...",
  hubWorkflowStatusRunning: "Running",
  hubWorkflowStatusCompleted: "Completed",
  hubWorkflowStatusFailed: "Failed",
  hubCreateBotTitle: "Create New Bot",
  hubBotNameLabel: "Name",
  hubBotNamePlaceholder: "e.g. Deploy Assistant",
  hubBotRoleLabel: "Role (Optional)",
  hubBotRolePlaceholder: "e.g. Code Reviewer",
  hubCreateBotBtn: "Create Bot",
  hubCreatingBtn: "Creating...",
  hubBotNameRequired: "Bot name is required.",
  hubBotCreatedNotice: 'Bot "{name}" created.',
  hubCreateBotFailed: "Failed to create bot.",
  hubCreateChannelTitle: "Create New Group Channel",
  hubChannelNameLabel: "Channel Name",
  hubChannelNamePlaceholder: "e.g. release-team",
  hubChannelTopicLabel: "Topic (Optional)",
  hubChannelTopicPlaceholder: "e.g. Deploy coordination & review",
  hubChannelMembersLabel: "Bot Members ({count} selected)",
  hubCreateChannelSubmit: "Create Channel",
  hubChannelNameRequired: "Channel name is required.",
  hubChannelCreatedNotice: 'Channel "{name}" created.',
  hubCreateChannelFailed: "Failed to create channel.",
  hubChannelSentNotice: "Message sent to group channel.",
  hubChannelSendFailed: "Failed to send to channel.",
  hubRoutineStartedNotice: "Routine started on {host} host.",
  hubRoutineRunFailed: "Failed to run routine.",
  hubWorkflowStartedNotice: "DAG workflow started on {host}.",
  hubWorkflowRunFailed: "Failed to run workflow.",
  hubVerifyAndRun: "Verify & Run",
  hubAutomationPinPrompt: 'Enter {host} Remote Admin PIN to run {kind} "{label}".',
  hubAutomationPinRequired: "Enter Remote Admin PIN.",
  hubNeedBotForChat: "No agents yet. Create a bot first to open chat.",
  hubTurnsFallback: "{count} turns",
  hubChannelMsgsLoadFailed: "Failed to load channel messages.",
  hubHostDataLoadFailed: "Failed to load data from {host} host.",
  hubEditBtn: "Edit",
  hubDeleteConfirmTitle: "Delete {kind}?",
  hubDeleteConfirmMessage: '"{name}" will be permanently deleted.',
  hubDeletingBtn: "Deleting...",
  hubPinModalTitle: "Remote Admin PIN Required",
  hubPinModalCloseA11y: "Close PIN prompt",
  hubPinRangePlaceholder: "Remote Admin PIN (4–32 characters)",
  hubVerifyingRun: "Running...",
  hubAutomationKindRoutine: "routine",
  hubAutomationKindWorkflow: "DAG workflow",
  hubCloseCreateBotA11y: "Close create bot",
  hubCloseCreateChannelA11y: "Close create channel",
  hubBotProviderLabel: "Provider",
  hubBotRefreshLive: "Refresh Live",
  hubBotRefreshing: "Refreshing...",
  hubBotRefreshModelsFailed: "Failed to refresh model list.",
  hubBotModelLabel: "Model ({shown}/{total}{live})",
  hubBotModelLiveTag: " · Live",
  hubBotSearchModelPlaceholder: "Search {provider} models...",
  hubBotModelBadgeNew: " • New",
  hubBotNoModelMatch: 'No models match "{query}".',
  hubBotCustomModelPlaceholder: "Or type a custom model ID...",
  hubBotPermModeLabel: "Permission Mode",
  hubBotPermWorkspace: "Workspace Only",
  hubBotPermAsk: "Ask Approval",
  hubBotPermFull: "Full Access (PIN)",
  hubBotPermTurbo: "Turbo Mode (PIN)",
  hubBotPinRequiredTitle: "{host} Remote Admin PIN Required",
  hubBotPinUnsetVps:
    "Remote Admin PIN is not set on the VPS host. Set it in Settings → Remote Admin PIN (VPS).",
  hubBotPinUnsetMac:
    "Remote Admin PIN is not set on the Mac host. Set it in SapBot Desktop → Settings → Pair Mobile.",
  hubBotPinNeededError: "Enter the {host} Host Remote Admin PIN to create a Full Access bot.",
  hubBotPinPlaceholder: "Enter Remote Admin PIN",
  hubNewRoutineBtn: "New Routine",
  hubNoRoutinesSubCrud: "Tap + New Routine to schedule an automated agent.",
  hubRoutineNextRun: "Next: {time}",
  hubRoutineLastStatus: "Last status: {status}",
  hubRoutineEnabledLabel: "Enabled",
  hubRoutinePausedLabel: "Paused",
  hubRoutineHandoffsCount: "{count} handoff(s)",
  hubRoutineModalNewTitle: "Create New Routine",
  hubRoutineModalEditTitle: "Edit Routine",
  hubRoutineNameLabel: "Routine Name",
  hubRoutineNamePlaceholder: "e.g. Morning Briefing",
  hubRoutineAgentLabel: "Target Agent",
  hubRoutinePromptLabel: "Routine Prompt",
  hubRoutinePromptPlaceholder: "What the agent should run when triggered...",
  hubRoutineScheduleTypeLabel: "Schedule Type",
  hubRoutineScheduleInterval: "Interval (Minutes)",
  hubRoutineScheduleCron: "Cron Expression",
  hubRoutineIntervalLabel: "Every (minutes)",
  hubRoutineCronLabel: "Cron (5-field)",
  hubRoutineCronPlaceholder: "e.g. 0 9 * * 1-5",
  hubRoutineActiveSwitchLabel: "Enable automatic schedule",
  hubRoutineCatchUpSwitchLabel: "Catch up missed run once after downtime",
  hubRoutineQuotaHoldChip: "Quota hold (429)",
  hubRoutineMissedChip: "Missed {count}x",
  estopSectionTitle: "Emergency Stop (ESTOP)",
  estopEngageBtn: "Pause All (Engage ESTOP)",
  estopReleaseBtn: "Resume (Release ESTOP)",
  estopEngagedBanner: "ESTOP Engaged — All agents & routines paused",
  meetingsSectionTitle: "Meeting Notes",
  hubRoutineHandoffsSection: "Routine Flow Handoffs",
  hubRoutineHandoffToLabel: "Handoff to Agent",
  hubRoutineHandoffInstructionPlaceholder: "Handoff instruction (optional)...",
  hubRoutineHandoffAddBtn: "Add Handoff",
  hubRoutineHandoffEmpty: "No handoffs to other agents yet.",
  hubRoutineValidationName: "Routine name is required.",
  hubRoutineValidationPrompt: "Routine prompt is required.",
  hubRoutineValidationAgent: "Select an agent first.",
  hubRoutineValidationInterval: "Interval must be between 1 and 43200 minutes.",
  hubRoutineValidationCron: "Cron expression is required in Cron mode.",
  hubRoutineCreatedNotice: 'Routine "{name}" created.',
  hubRoutineUpdatedNotice: 'Routine "{name}" updated.',
  hubRoutineDeletedNotice: 'Routine "{name}" deleted.',
  hubRoutineToggledNotice: 'Routine "{name}" {state}.',
  hubRoutineSaveFailed: "Failed to save routine.",
  hubRoutineDeleteFailed: "Failed to delete routine.",
  hubRoutineToggleFailed: "Failed to toggle routine.",
  hubRoutineHandoffAdded: "Routine handoff added.",
  hubRoutineHandoffDeleted: "Routine handoff deleted.",
  hubRoutineHandoffFailed: "Failed to update routine handoff.",
  hubNewWorkflowBtn: "New Workflow",
  hubNoWorkflowsSubCrud: "Tap + New Workflow to chain multi-agent steps.",
  hubWorkflowWebhookBadge: "Webhook: /{slug}",
  hubWorkflowRecentRunsLabel: "Recent Runs",
  hubWorkflowStepStatusPending: "Pending",
  hubWorkflowModalNewTitle: "Create New Workflow",
  hubWorkflowModalEditTitle: "Edit Workflow",
  hubWorkflowNameLabel: "Workflow Name",
  hubWorkflowNamePlaceholder: "e.g. Review & Release",
  hubWorkflowDescLabel: "Description (Optional)",
  hubWorkflowDescPlaceholder: "Short summary of this workflow...",
  hubWorkflowWebhookSlugLabel: "Webhook Slug (Optional)",
  hubWorkflowWebhookSlugPlaceholder: "e.g. deploy-hook (letters, numbers, -, _)",
  hubWorkflowStepsLabel: "Workflow Steps ({count})",
  hubWorkflowAddStepBtn: "Add Step",
  hubWorkflowStepTitle: "Step #{index}",
  hubWorkflowStepNamePlaceholder: "Step name (e.g. Code Analysis)",
  hubWorkflowStepPromptPlaceholder: "Step prompt (use {{input}} or {{prev}})...",
  hubWorkflowStepMoveUp: "Up",
  hubWorkflowStepMoveDown: "Down",
  hubWorkflowValidationName: "Workflow name is required.",
  hubWorkflowValidationSteps: "Add at least one step with a name, agent, and prompt.",
  hubWorkflowValidationSlug:
    "Webhook slug may only contain letters, numbers, hyphens (-), or underscores (_).",
  hubWorkflowCreatedNotice: 'Workflow "{name}" created.',
  hubWorkflowUpdatedNotice: 'Workflow "{name}" updated.',
  hubWorkflowDeletedNotice: 'Workflow "{name}" deleted.',
  hubWorkflowSaveFailed: "Failed to save workflow.",
  hubWorkflowDeleteFailed: "Failed to delete workflow.",
  hubAutomationInlinePinTitle: "Remote Admin PIN Required ({host})",
  hubAutomationInlinePinSub: "The host requires the Remote Admin PIN to save or modify this automation.",
  hubAutomationPinUnset: "Remote Admin PIN is not configured on the {host} host.",
  hubSaveWithPinBtn: "Save with PIN",

  chatQuoteBtn: "Quote",
  chatQuoteReplyAction: "Quote Message in Reply",
  chatReplyingToLabel: "Replying to {role}:",
  chatClearReplyA11y: "Clear quoted reply",
  chatCheckpointsBtn: "Checkpoints",
  chatCheckpointsModalTitle: "Checkpoints & Undo Turn",
  chatCheckpointsEmpty: "No file checkpoints recorded for this thread yet.",
  chatCheckpointFilesChanged: "Checkpoint · {count} files changed",
  chatCheckpointRestoredBadge: "Restored ({count} files)",
  chatCheckpointUndoBtn: "Undo Turn",
  chatCheckpointUndoRestore: "Undo restore",
  chatCheckpointUndoConfirmTitle: "Restore Checkpoint?",
  chatCheckpointUndoConfirmBody:
    "Restoring will change {count} files. Restore the workspace, including later changes? A safety checkpoint will be saved.",
  chatCheckpointUndoSuccess: "Restored {count} workspace file(s).",
  chatCheckpointUndoFailed: "Failed to restore checkpoint.",
  chatCheckpointRestorePinLabel: "Enter Admin PIN to restore {count} file(s) from this checkpoint.",
  settingsAuditTitle: "SECURITY AUDIT LOGS",
  settingsAuditDesc:
    "Record of permission approvals, Admin PIN checks, vault changes, bridges, and sensitive host actions.",
  settingsAuditEmpty: "No audit log entries yet.",
  settingsAuditViewBtn: "View Logs ({total})",
  settingsAuditModalTitle: "Security Audit Logs",
  settingsAuditFilterAll: "All",
  settingsAuditCatSecurity: "Security",
  settingsAuditCatPermission: "Permission",
  settingsAuditCatVault: "Vault",
  settingsAuditCatTool: "Tool",
  settingsAuditCatProvider: "Provider",
  settingsAuditCatBridge: "Bridge",
  settingsAuditRefreshBtn: "Refresh",
  settingsAuditClearBtn: "Clear Logs",
  settingsAuditClearConfirmTitle: "Clear Audit Logs?",
  settingsAuditClearConfirmBody:
    "Delete all security audit log entries from the host database? This requires Admin PIN.",
  settingsAuditClearedNotice: "Cleared {count} audit log entries.",
  settingsAuditLoadFailed: "Failed to load audit logs.",
  settingsAuditClearFailed: "Failed to clear audit logs.",
  settingsAuditPinPromptLabel: "Enter Admin PIN to clear security audit logs.",
  hubRoutinesViewList: "List",
  hubRoutinesViewCalendar: "Calendar",
  hubRoutinesCalendarDayEmpty: "No routines scheduled for this day.",
  hubRoutinesCalendarIntervalNote: "{minutes}m interval",
  hubRoutinesCalendarAllCount: "{count} scheduled",
  hubRoutinesCalendarNextDaysTitle: "NEXT 7 DAYS SCHEDULE",
  settingsBridgesTitle: "MESSAGING BRIDGES & WEBHOOKS",
  settingsBridgesDesc:
    "Connect WhatsApp QR, Telegram, Discord, Slack, and receive external HTTP webhook triggers.",
  settingsBridgesSummaryLine: "{bridges} active bridges · {webhooks} webhooks",
  settingsBridgesManageBtn: "Manage Bridges ({count})",
  settingsWebhooksManageBtn: "Manage Webhooks ({count})",
  settingsBridgesModalTitle: "Messaging Bridges",
  settingsBridgesNewBtn: "+ New Bridge",
  settingsBridgesEmpty: "No messaging bridges configured yet.",
  settingsBridgesPlatformLabel: "Platform",
  settingsBridgesNameLabel: "Bridge Name",
  settingsBridgesNamePlaceholder: "e.g. Team WhatsApp",
  settingsBridgesTargetTypeLabel: "Target Type",
  settingsBridgesTargetTypeAgent: "Agent",
  settingsBridgesTargetTypeChannel: "Channel",
  settingsBridgesTargetTypeWorkflow: "Workflow",
  settingsBridgesTargetLabel: "Target",
  settingsBridgesBotTokenLabel: "Bot Token",
  settingsBridgesBotTokenPlaceholder: "Paste bot token...",
  settingsBridgesWebhookUrlLabel: "Webhook URL",
  settingsBridgesAllowedChatLabel: "Allowed Chat / Channel ID (optional)",
  settingsBridgesAllowedSendersLabel: "Allowed Senders / Phone Numbers (comma-separated, optional)",
  settingsBridgesCreateBtn: "Save Bridge",
  settingsBridgesCreatedNotice: "Bridge {name} created.",
  settingsBridgesTestBtn: "Test",
  settingsBridgesTestingBtn: "Testing...",
  settingsBridgesTestOk: "Bridge test message succeeded.",
  settingsBridgesTestFailed: "Bridge test failed: {error}",
  settingsBridgesWaConnectBtn: "Connect QR",
  settingsBridgesWaDisconnectBtn: "Disconnect",
  settingsBridgesWaQrHint: "Scan this QR code from WhatsApp → Linked Devices on your phone.",
  settingsBridgesWaInitializing: "Preparing WhatsApp QR...",
  settingsBridgesWaConnectedAs: "Connected as {identity}",
  settingsBridgesDeleteConfirmTitle: "Delete Bridge?",
  settingsBridgesDeleteConfirmBody: 'Delete bridge "{name}"? Any active connection session will be stopped.',
  settingsBridgesPinPromptLabel: "Enter Admin PIN to manage bridges.",
  settingsWebhooksModalTitle: "Webhook Routes",
  settingsWebhooksNewBtn: "+ New Webhook",
  settingsWebhooksEmpty: "No external webhook routes yet.",
  settingsWebhooksNameLabel: "Webhook Name",
  settingsWebhooksNamePlaceholder: "e.g. Deploy Hook",
  settingsWebhooksSlugLabel: "URL Slug (a-z, 0-9, -, _)",
  settingsWebhooksSecretLabel: "Secret Bearer / Header (optional)",
  settingsWebhooksPromptLabel: "Prompt Template",
  settingsWebhooksCreateBtn: "Save Webhook",
  settingsWebhooksCreatedNotice: "Webhook {name} created.",
  settingsWebhooksCopyUrlBtn: "Copy URL",
  settingsWebhooksCopiedNotice: "Webhook URL copied / ready to share.",
  settingsWebhooksTriggersCount: "{count} triggers",
  settingsWebhooksDeleteConfirmTitle: "Delete Webhook?",
  settingsWebhooksDeleteConfirmBody: 'Delete webhook route "{name}"?',
  settingsWebhooksPinPromptLabel: "Enter Admin PIN to manage webhooks.",
  chatPdfLoading: "Loading PDF preview...",
  chatPdfReloadBtn: "Reload",
  chatPdfAndroidHint: "PDF cached and ready to open in your Android document reader.",
  chatPdfOpenBtn: "Open / Share PDF",
  chatPdfLoadFailed: "Failed to load PDF preview.",
  chatVideoNativeError: "In-app video player failed to load media.",
  rdCodecH264Label: "H.264",
  rdCodecJpegLabel: "JPEG",
  rdCodecFallbackNotice: "Switched to JPEG fallback because WebCodecs H.264 is unavailable on this device.",
  closePanel: "Close panel",
  settingsBiometricUnlockDesc: "Use {label} alongside your App PIN when unlocking the app.",
  settingsBiometricEnabledNotice: "{label} enabled.",
  settingsBiometricDisabledNotice: "{label} disabled.",
  settingsBiometricToggleFailed: "Failed to update biometrics.",
  settingsHostPersonalityNeedPin: "Enter Admin PIN to save Host Personality.",
  settingsHostPersonalityUpdated: "Host Personality updated.",
  settingsHostPersonalityUpdateFailed: "Failed to update Host Personality.",
  settingsHostPersonalityHint: "{count}/{max} · Admin PIN required when enabled",
  settingsHostPersonalitySaveBtn: "Save Host Personality",
  settingsRemoteBiometricTitle: "{label} for Remote Admin PIN",
  settingsRemoteBiometricDesc:
    "Admin PIN is stored encrypted in the device Keychain and only unlocked via {label}.",
  settingsRemoteBiometricDisabled: "{label} for Remote Admin PIN disabled.",
  settingsSaveForBiometricTitle: "Save for {label}",
  settingsSaveForBiometricDesc: "Unlock automatically on this device after {label} verification.",
  settingsSaveForBiometricA11y: "Save Admin PIN for {label}",
};

export const MOBILE_DICTIONARIES: Record<AppLanguage, SapBotMobileStrings> = {
  id: ID,
  en: EN,
};

export type MobileStringKey = keyof SapBotMobileStrings;

export function normalizeAppLanguage(lang: unknown): AppLanguage {
  return lang === "en" ? "en" : "id";
}

export function getMobileStrings(lang: AppLanguage | string | undefined): SapBotMobileStrings {
  return lang === "en" ? MOBILE_DICTIONARIES.en : MOBILE_DICTIONARIES.id;
}

export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}|\{\s*(\w+)\s*\}/g, (match, doubleKey, singleKey) => {
    const key = (doubleKey ?? singleKey) as string;
    if (Object.hasOwn(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

export interface MobileTranslator {
  (key: MobileStringKey, params?: Record<string, string | number>): string;
  (en: string, id: string, params?: Record<string, string | number>): string;
}

export function createMobileTranslator(lang: AppLanguage | string | undefined): MobileTranslator {
  const resolvedLang = normalizeAppLanguage(lang);
  const strings = getMobileStrings(resolvedLang);

  function translate(key: MobileStringKey, params?: Record<string, string | number>): string;
  function translate(en: string, id: string, params?: Record<string, string | number>): string;
  function translate(
    keyOrEn: string,
    idOrParams?: string | Record<string, string | number>,
    maybeParams?: Record<string, string | number>,
  ): string {
    if (typeof idOrParams === "string") {
      const template = resolvedLang === "en" ? keyOrEn : idOrParams;
      return interpolate(template, maybeParams);
    }
    const key = keyOrEn as MobileStringKey;
    const template = strings[key] ?? keyOrEn;
    return interpolate(template, idOrParams);
  }

  return translate;
}

export interface MobileI18nApi {
  language: AppLanguage;
  setLanguage: (next: AppLanguage) => Promise<void>;
  strings: SapBotMobileStrings;
  t: MobileTranslator;
}

const DEFAULT_I18N: MobileI18nApi = {
  language: "id",
  setLanguage: async () => {},
  strings: ID,
  t: createMobileTranslator("id"),
};

const I18nContext = createContext<MobileI18nApi>(DEFAULT_I18N);

export function I18nProvider({
  initialLanguage,
  children,
}: {
  initialLanguage?: AppLanguage;
  children: ReactNode;
}) {
  const [language, setLanguageState] = useState<AppLanguage>(() =>
    initialLanguage !== undefined ? normalizeAppLanguage(initialLanguage) : "id",
  );
  const manualOverrideRef = useRef(initialLanguage !== undefined);

  useEffect(() => {
    if (initialLanguage !== undefined) {
      manualOverrideRef.current = true;
      setLanguageState(normalizeAppLanguage(initialLanguage));
      return;
    }
    let active = true;
    void readMobileLanguage().then((saved) => {
      if (active && !manualOverrideRef.current) {
        setLanguageState(saved);
      }
    });
    return () => {
      active = false;
    };
  }, [initialLanguage]);

  const setLanguage = useCallback(async (next: AppLanguage) => {
    const normalized = normalizeAppLanguage(next);
    manualOverrideRef.current = true;
    setLanguageState(normalized);
    await writeMobileLanguage(normalized);
  }, []);

  const value = useMemo<MobileI18nApi>(() => {
    const strings = getMobileStrings(language);
    return {
      language,
      setLanguage,
      strings,
      t: createMobileTranslator(language),
    };
  }, [language, setLanguage]);

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): MobileI18nApi {
  return useContext(I18nContext);
}
