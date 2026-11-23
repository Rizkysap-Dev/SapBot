import { useEffect } from "react";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { HorizonPalette } from "../../theme";
import { MotionPressable } from "../MobileMotion";

export function HorizonSwitch({
  value,
  onPress,
  palette,
  accessibilityLabel,
}: {
  value: boolean;
  onPress: () => void;
  palette: HorizonPalette;
  accessibilityLabel?: string;
}) {
  const isLight = palette.mode === "light";
  const offTrack = isLight ? "#CBD5E1" : "#25293E";
  const reduced = useReducedMotion();
  const knobX = useSharedValue(value ? 20 : 0);

  useEffect(() => {
    const target = value ? 20 : 0;
    if (reduced) {
      knobX.value = target;
    } else {
      knobX.value = withTiming(target, { duration: 180, easing: Easing.out(Easing.cubic) });
    }
  }, [knobX, reduced, value]);

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: knobX.value }],
  }));

  return (
    <MotionPressable
      onPress={onPress}
      haptic="selection"
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      style={{
        width: 42,
        height: 22,
        borderRadius: 99,
        padding: 3,
        justifyContent: "center",
        alignItems: "flex-start",
        backgroundColor: value ? palette.emerald : offTrack,
      }}
    >
      <Animated.View
        style={[
          {
            width: 16,
            height: 16,
            borderRadius: 99,
            backgroundColor: "#FFFFFF",
          },
          knobStyle,
        ]}
      />
    </MotionPressable>
  );
}
