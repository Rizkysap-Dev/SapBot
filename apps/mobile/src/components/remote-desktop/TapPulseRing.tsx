import { useEffect } from "react";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

export function TapPulseRing({ x, y, seq, color }: { x: number; y: number; seq: number; color: string }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(0.45);
  const opacity = useSharedValue(0.95);

  useEffect(() => {
    if (reduced) {
      scale.value = 1;
      opacity.value = 0.85;
      opacity.value = withTiming(0, { duration: 220 });
      return;
    }
    scale.value = 0.45;
    opacity.value = 0.95;
    scale.value = withTiming(1.9, { duration: 300, easing: Easing.out(Easing.cubic) });
    opacity.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.quad) });
  }, [opacity, reduced, scale, seq]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: x - 14,
          top: y - 14,
          width: 28,
          height: 28,
          borderRadius: 99,
          borderWidth: 2,
          borderColor: color,
        },
        animStyle,
      ]}
    />
  );
}
