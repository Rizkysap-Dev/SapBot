import {
  type ComponentRef,
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";

export function useKeyboardHeight(active = true): {
  keyboardVisible: boolean;
  keyboardHeight: number;
  keyboardScreenY: number;
} {
  const { height: windowHeight } = useWindowDimensions();
  const [metrics, setMetrics] = useState<{ height: number; screenY: number }>({ height: 0, screenY: 0 });

  useEffect(() => {
    if (!active) {
      setMetrics({ height: 0, screenY: 0 });
      return;
    }

    const computeMetrics = (end?: { height?: number; screenY?: number } | null) => {
      if (!end) return { height: 0, screenY: 0 };
      const rawHeight = Math.max(0, end.height ?? 0);
      const screenY = Math.max(0, end.screenY ?? 0);
      if (rawHeight <= 0) return { height: 0, screenY: 0 };
      if (Platform.OS === "ios") {
        if (screenY >= windowHeight) return { height: 0, screenY: 0 };
        const isFloating = screenY > 0 && screenY + rawHeight < windowHeight - 40;
        if (isFloating) return { height: 0, screenY: 0 };
        const fromScreenY = screenY > 0 ? Math.max(0, windowHeight - screenY) : 0;
        return { height: Math.min(windowHeight, Math.max(rawHeight, fromScreenY)), screenY };
      }
      return { height: rawHeight, screenY };
    };

    if (Keyboard.isVisible()) {
      setMetrics(computeMetrics(Keyboard.metrics()));
    } else {
      setMetrics({ height: 0, screenY: 0 });
    }

    const onShow = (event?: { endCoordinates?: { height?: number; screenY?: number } | null }) => {
      setMetrics(computeMetrics(event?.endCoordinates));
    };
    const onHide = () => {
      setMetrics({ height: 0, screenY: 0 });
    };

    const subs =
      Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", onShow),
            Keyboard.addListener("keyboardDidShow", onShow),
            Keyboard.addListener("keyboardWillChangeFrame", onShow),
            Keyboard.addListener("keyboardWillHide", onHide),
            Keyboard.addListener("keyboardDidHide", onHide),
          ]
        : [Keyboard.addListener("keyboardDidShow", onShow), Keyboard.addListener("keyboardDidHide", onHide)];

    return () => {
      for (const sub of subs) {
        sub.remove();
      }
    };
  }, [active, windowHeight]);

  return {
    keyboardVisible: metrics.height > 0,
    keyboardHeight: metrics.height,
    keyboardScreenY: metrics.screenY,
  };
}

export function useMeasuredKeyboardPadding(
  containerRef: RefObject<ComponentRef<typeof View> | null>,
  enabled = true,
): { keyboardVisible: boolean; keyboardHeight: number; keyboardPadding: number } {
  const { height: windowHeight } = useWindowDimensions();
  const { keyboardVisible, keyboardHeight, keyboardScreenY } = useKeyboardHeight(enabled);
  const [measuredPadding, setMeasuredPadding] = useState(0);

  useEffect(() => {
    if (!enabled || keyboardHeight <= 0) {
      setMeasuredPadding(0);
      return;
    }

    let cancelled = false;
    if (Platform.OS === "ios") {
      setMeasuredPadding(keyboardHeight);
    }

    const measure = () => {
      if (cancelled) return;
      const node = containerRef.current;
      if (!node || typeof node.measureInWindow !== "function") {
        setMeasuredPadding(Platform.OS === "ios" ? keyboardHeight : 0);
        return;
      }
      node.measureInWindow((_x, y, _w, h) => {
        if (cancelled) return;
        if (h <= 0) {
          setMeasuredPadding(Platform.OS === "ios" ? keyboardHeight : 0);
          return;
        }
        const bottomY = y + h;
        if (keyboardScreenY > 0) {
          const overlap = Math.min(keyboardHeight, Math.max(0, bottomY - keyboardScreenY));
          setMeasuredPadding(overlap);
        } else if (Platform.OS === "ios") {
          setMeasuredPadding(keyboardHeight);
        } else {
          // On Android if screenY isn't provided, avoid double-padding when adjustResize already shrank the container
          setMeasuredPadding(bottomY >= windowHeight - 24 ? keyboardHeight : 0);
        }
      });
    };

    const raf = requestAnimationFrame(measure);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [containerRef, enabled, keyboardHeight, keyboardScreenY, windowHeight]);

  return {
    keyboardVisible,
    keyboardHeight,
    keyboardPadding: enabled && keyboardHeight > 0 ? measuredPadding : 0,
  };
}

interface KeyboardSheetModalProps {
  visible: boolean;
  onClose: () => void;
  animationType?: "slide" | "fade" | "none";
  header?: ReactNode;
  scrollable?: boolean;
  sheetStyle?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

export function KeyboardSheetModal({
  visible,
  onClose,
  animationType = "fade",
  header,
  scrollable = true,
  sheetStyle,
  contentContainerStyle,
  children,
}: PropsWithChildren<KeyboardSheetModalProps>) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { keyboardVisible, keyboardHeight } = useKeyboardHeight(visible);
  const reduced = useReducedMotion();
  const sheetOpacity = useSharedValue(0);
  const sheetOffset = useSharedValue(22);

  useEffect(() => {
    if (visible) {
      sheetOpacity.value = 0;
      sheetOffset.value = reduced ? 0 : 22;
      sheetOpacity.value = withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) });
      sheetOffset.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) });
    }
  }, [reduced, sheetOffset, sheetOpacity, visible]);

  const sheetAnimStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetOffset.value }],
  }));

  const maxSheetHeight = Math.max(220, windowHeight - keyboardHeight - Math.max(insets.top, 20) - 16);
  const bottomPadding =
    Platform.OS === "android" && keyboardVisible
      ? keyboardHeight + 12
      : keyboardVisible
        ? 12
        : Math.max(insets.bottom, 20);

  return (
    <Modal visible={visible} transparent animationType={animationType} onRequestClose={onClose}>
      <KeyboardAvoidingView
        enabled={visible && Platform.OS === "ios"}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={0}
        style={styles.backdrop}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel={strings.closePanel}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        />
        <Animated.View
          style={[
            styles.sheet,
            {
              maxHeight: maxSheetHeight,
              paddingBottom: bottomPadding,
            },
            sheetAnimStyle,
            sheetStyle,
          ]}
        >
          <View style={styles.handle} />
          {header}
          {scrollable ? (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              showsVerticalScrollIndicator={false}
              bounces={false}
              nestedScrollEnabled
            >
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: isLight ? "rgba(15, 16, 19, 0.45)" : "rgba(5, 6, 10, 0.85)",
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: palette.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 18,
      paddingTop: 10,
      gap: 10,
    },
    handle: {
      width: 38,
      height: 4,
      borderRadius: 99,
      backgroundColor: isLight ? "#D1D5DB" : "#24252B",
      alignSelf: "center",
      marginBottom: 2,
    },
    scroll: {
      flexGrow: 0,
      flexShrink: 1,
    },
    scrollContent: {
      gap: 10,
      paddingBottom: 4,
    },
  });
}
