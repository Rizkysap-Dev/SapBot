import { type BotShape, isDarkBotHex } from "@sapbot/contracts";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useHorizonPalette } from "../theme";

function isVeryLightHex(hex: string): boolean {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 220;
}

interface MobileBotAvatarProps {
  shape?: BotShape;
  color: string;
  size?: number;
  running?: boolean;
  animated?: boolean;
}

/**
 * Pure React Native Flat 2D Multi-Shape Bot Avatar.
 * Renders all 10 silhouettes with left-offset 3/4 twin vertical pill eyes,
 * subtle UI-thread blink & running pulse, and automatic rim contrast.
 */
export function MobileBotAvatar({
  shape = "bulat",
  color,
  size = 38,
  running = false,
  animated = true,
}: MobileBotAvatarProps) {
  const palette = useHorizonPalette();
  const reduced = useReducedMotion();
  const shouldAnimate = animated && !reduced && size >= 22;

  const eyeScaleY = useSharedValue(1);
  const ringScale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);

  useEffect(() => {
    if (!shouldAnimate) {
      eyeScaleY.value = 1;
      return;
    }
    eyeScaleY.value = withRepeat(
      withSequence(
        withDelay(4200, withTiming(0.16, { duration: 90, easing: Easing.out(Easing.quad) })),
        withTiming(1, { duration: 110, easing: Easing.out(Easing.quad) }),
      ),
      -1,
      false,
    );
  }, [eyeScaleY, shouldAnimate]);

  useEffect(() => {
    if (!running || reduced) {
      ringScale.value = 1;
      ringOpacity.value = 0;
      return;
    }
    ringScale.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 0 }),
        withTiming(1.9, { duration: 1300, easing: Easing.out(Easing.cubic) }),
      ),
      -1,
      false,
    );
    ringOpacity.value = withRepeat(
      withSequence(
        withTiming(0.75, { duration: 0 }),
        withTiming(0, { duration: 1300, easing: Easing.out(Easing.cubic) }),
      ),
      -1,
      false,
    );
  }, [reduced, ringOpacity, ringScale, running]);

  const eyeAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: eyeScaleY.value }],
  }));

  const ringAnimStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));

  const safeColor = typeof color === "string" && color.trim().length > 0 ? color : "#3B9EFF";
  const darkFill = isDarkBotHex(safeColor);
  const lightFill = isVeryLightHex(safeColor);
  const eyeColor = darkFill ? "#F8FAFC" : "#0B0C10";
  const rimStyle = darkFill
    ? { borderWidth: 1, borderColor: "#3A3C44" }
    : lightFill
      ? { borderWidth: 1, borderColor: "rgba(15, 23, 42, 0.16)" }
      : null;
  const k = size / 32;

  const eyeLStyle = {
    position: "absolute" as const,
    left: 7.4 * k,
    top: (shape === "segitiga" ? 14.5 : shape === "antena" ? 15 : 11.8) * k,
    width: Math.max(2, 2.6 * k),
    height: Math.max(4, 6 * k),
    borderRadius: 99,
    backgroundColor: eyeColor,
  };

  const eyeRStyle = {
    position: "absolute" as const,
    left: 12.5 * k,
    top: (shape === "segitiga" ? 14 : shape === "antena" ? 14.5 : 11.4) * k,
    width: Math.max(2.5, 3.4 * k),
    height: Math.max(4.5, 7 * k),
    borderRadius: 99,
    backgroundColor: eyeColor,
  };

  const renderBody = () => {
    if (shape === "antena") {
      const headH = Math.round(size * 0.72);
      return (
        <View style={{ width: size, height: size, alignItems: "center", justifyContent: "flex-end" }}>
          <View
            style={[
              {
                position: "absolute",
                top: 0,
                width: Math.max(4, 5.4 * k),
                height: Math.max(4, 5.4 * k),
                borderRadius: 99,
                backgroundColor: safeColor,
              },
              rimStyle,
            ]}
          />
          <View
            style={{
              position: "absolute",
              top: 4 * k,
              width: Math.max(2, 2.5 * k),
              height: 5 * k,
              backgroundColor: safeColor,
            }}
          />
          <View
            style={[
              {
                width: size * 0.88,
                height: headH,
                borderRadius: Math.round(size * 0.25),
                backgroundColor: safeColor,
                overflow: "hidden",
              },
              rimStyle,
            ]}
          />
        </View>
      );
    }

    if (shape === "berlian") {
      const inner = Math.round(size * 0.72);
      return (
        <View
          style={[
            {
              width: inner,
              height: inner,
              borderRadius: Math.round(inner * 0.24),
              backgroundColor: safeColor,
              transform: [{ rotate: "45deg" }],
            },
            rimStyle,
          ]}
        />
      );
    }

    const radiusMap: Record<Exclude<BotShape, "antena" | "berlian">, object> = {
      bulat: { width: size, height: size, borderRadius: size / 2 },
      squircle: { width: size, height: size, borderRadius: Math.round(size * 0.28) },
      heksagon: {
        width: size * 0.94,
        height: size * 0.94,
        borderRadius: Math.round(size * 0.22),
        transform: [{ rotate: "15deg" }],
      },
      segitiga: {
        width: size * 0.94,
        height: size * 0.9,
        borderTopLeftRadius: Math.round(size * 0.48),
        borderTopRightRadius: Math.round(size * 0.48),
        borderBottomLeftRadius: Math.round(size * 0.24),
        borderBottomRightRadius: Math.round(size * 0.24),
      },
      awan: {
        width: size,
        height: size * 0.88,
        borderRadius: Math.round(size * 0.36),
      },
      kubah: {
        width: size * 0.94,
        height: size,
        borderTopLeftRadius: size / 2,
        borderTopRightRadius: size / 2,
        borderBottomLeftRadius: Math.round(size * 0.22),
        borderBottomRightRadius: Math.round(size * 0.22),
      },
      kapsul: {
        width: size,
        height: Math.round(size * 0.72),
        borderRadius: 999,
      },
      perisai: {
        width: size * 0.92,
        height: size,
        borderTopLeftRadius: Math.round(size * 0.24),
        borderTopRightRadius: Math.round(size * 0.24),
        borderBottomLeftRadius: Math.round(size * 0.5),
        borderBottomRightRadius: Math.round(size * 0.5),
      },
    };

    const dims = radiusMap[shape in radiusMap ? shape : "bulat"];
    return <View style={[dims, { backgroundColor: safeColor }, rimStyle]} />;
  };

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      {renderBody()}
      <Animated.View style={[eyeLStyle, eyeAnimStyle]} />
      <Animated.View style={[eyeRStyle, eyeAnimStyle]} />
      {running ? (
        <View style={styles.liveWrap}>
          <Animated.View style={[styles.liveRing, ringAnimStyle]} />
          <View style={[styles.liveDot, { borderColor: palette.card }]} />
        </View>
      ) : null}
    </View>
  );
}

interface MobileChannelClusterProps {
  colors?: readonly string[];
  size?: number;
}

/**
 * 2x2 mini bot cluster icon for shared channels (never renders '#').
 */
export function MobileChannelCluster({ colors, size = 32 }: MobileChannelClusterProps) {
  const palette: [string, string, string, string] = [
    colors?.[0] || "#FF4D8D",
    colors?.[1] || "#F8FAFC",
    colors?.[2] || "#3B9EFF",
    colors?.[3] || "#FF9829",
  ];
  const dotSize = Math.floor((size - 3) / 2);

  return (
    <View style={{ width: size, height: size, flexDirection: "row", flexWrap: "wrap", gap: 3 }}>
      {palette.map((c, idx) => (
        <MobileBotAvatar key={`${c}-${idx}`} shape="bulat" color={c} size={dotSize} animated={false} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  liveWrap: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 10,
    height: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  liveRing: {
    position: "absolute",
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: "#2CE58B",
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: "#2CE58B",
    borderWidth: 2,
    borderColor: "#0E0F12",
  },
});
