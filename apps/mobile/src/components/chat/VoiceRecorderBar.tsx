import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import { SpectralHorizonMobile } from "../SpectralHorizonMobile";

export function VoiceRecorderBar({
  dictating,
  strings,
  styles,
  onStopDictation,
}: {
  dictating: boolean;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onStopDictation: () => void;
}) {
  return (
    <View style={styles.voiceSheetCard}>
      <View style={styles.voiceSheetHeader}>
        <View style={styles.voiceSheetBadgeRow}>
          <View style={[styles.voiceSheetDot, { backgroundColor: dictating ? "#FF4D1A" : "#F59E0B" }]} />
          <Text style={styles.voiceSheetTitle}>
            {dictating ? strings.chatDictatingTitle : strings.chatProcessingVoiceTitle}
          </Text>
        </View>
        {dictating ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={strings.chatUseVoiceBtn}
            onPress={onStopDictation}
            style={styles.voiceSheetDonePill}
          >
            <Text style={styles.voiceSheetDoneText}>{strings.chatUseVoiceBtn}</Text>
          </Pressable>
        ) : (
          <ActivityIndicator size="small" color="#00E5FF" />
        )}
      </View>
      <SpectralHorizonMobile
        state={dictating ? "listening" : "thinking"}
        level={dictating ? 0.84 : 0.48}
        height={108}
        bgColor="#030408"
      />
    </View>
  );
}
