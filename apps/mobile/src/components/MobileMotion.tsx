import * as Haptics from "expo-haptics";
import type { PropsWithChildren } from "react";
import { useEffect } from "react";
import { Platform, Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

export type HapticTone = "light" | "medium" | "selection" | "success" | "warning" | "error";

export function triggerHaptic(tone: HapticTone = "light"): void {
  if (Platform.OS === "web") return;
  try {
    if (tone === "selection") {
      void Haptics.selectionAsync().catch(() => {});
      return;
    }
    if (tone === "success") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      return;
    }
    if (tone === "warning") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    if (tone === "error") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      return;
    }
    const style = tone === "medium" ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light;
    void Haptics.impactAsync(style).catch(() => {});
  } catch {
    // Ignore unsupported platforms
  }
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface MotionPressableProps extends Omit<PressableProps, "style"> {
  style?: StyleProp<ViewStyle>;
  haptic?: HapticTone | false;
  staticMotion?: boolean;
}

export function MotionPressable({
  disabled,
  haptic = false,
  staticMotion = false,
  style,
  onPressIn,
  onPressOut,
  onPress,
  children,
  ...rest
}: PropsWithChildren<MotionPressableProps>) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const canScale = !disabled && !staticMotion && !reduced;

  useEffect(() => {
    if (!canScale) {
      scale.value = withTiming(1, { duration: 120 });
    }
  }, [canScale, scale]);

  return (
    <AnimatedPressable
      disabled={disabled}
      onPressIn={(e) => {
        if (canScale) {
          scale.value = withTiming(0.96, { duration: 120, easing: Easing.out(Easing.quad) });
        }
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 20, stiffness: 320, mass: 0.7 });
        onPressOut?.(e);
      }}
      onResponderTerminate={() => {
        scale.value = withSpring(1, { damping: 20, stiffness: 320, mass: 0.7 });
      }}
      onPress={(e) => {
        if (!disabled && haptic) {
          triggerHaptic(haptic);
        }
        onPress?.(e);
      }}
      style={[style, animatedStyle]}
      {...rest}
    >
      {children}
    </AnimatedPressable>
  );
}

interface MotionEntranceProps {
  delayMs?: number;
  offsetY?: number;
  style?: StyleProp<ViewStyle>;
}

export function MotionEntrance({
  delayMs = 0,
  offsetY = 10,
  style,
  children,
}: PropsWithChildren<MotionEntranceProps>) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(reduced ? 0 : offsetY);

  useEffect(() => {
    opacity.value = withDelay(delayMs, withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }));
    if (!reduced) {
      translateY.value = withDelay(
        delayMs,
        withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) }),
      );
    } else {
      translateY.value = 0;
    }
  }, [delayMs, opacity, reduced, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return <Animated.View style={[style, animStyle]}>{children}</Animated.View>;
}

interface MotionPulseDotProps {
  color: string;
  size?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function MotionPulseDot({ color, size = 8, active = true, style }: MotionPulseDotProps) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(1);
  const fade = useSharedValue(1);

  useEffect(() => {
    if (!active) {
      pulse.value = withTiming(1, { duration: 150 });
      fade.value = withTiming(1, { duration: 150 });
      return;
    }
    if (reduced) {
      pulse.value = 1;
      fade.value = withRepeat(
        withSequence(
          withTiming(0.45, { duration: 650, easing: Easing.inOut(Easing.quad) }),
          withTiming(1, { duration: 650, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
      return;
    }
    fade.value = withRepeat(
      withSequence(
        withTiming(0.55, { duration: 650, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 650, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.3, { duration: 650, easing: Easing.out(Easing.quad) }),
        withTiming(1, { duration: 650, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
  }, [active, fade, pulse, reduced]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ scale: pulse.value }],
  }));

  return (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          borderRadius: 999,
          backgroundColor: color,
        },
        style,
        animStyle,
      ]}
    />
  );
}
