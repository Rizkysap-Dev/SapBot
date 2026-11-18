import { useEffect, useId } from "react";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

interface SapBotMarkProps {
  size?: number;
  pulse?: boolean;
}

/**
 * Official SapBot Versi 1 App Logo — Orbital Core inside Linear Obsidian squircle.
 * Matches SapBot.pen Brand/AppIcon-V1-Obsidian and desktop/mobile app icons.
 */
export function SapBotMark({ size = 26, pulse = false }: SapBotMarkProps) {
  const uid = useId().replace(/:/g, "");
  const clipId = `sapbot-clip-${uid}`;
  const gradId = `sapbot-grad-${uid}`;
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  useEffect(() => {
    if (!pulse) {
      scale.value = withTiming(1, { duration: 150 });
      opacity.value = withTiming(1, { duration: 150 });
      return;
    }
    if (reduced) {
      scale.value = 1;
      opacity.value = withRepeat(
        withSequence(
          withTiming(0.75, { duration: 850, easing: Easing.inOut(Easing.quad) }),
          withTiming(1, { duration: 850, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
      return;
    }
    scale.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 850, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 850, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    opacity.value = withRepeat(
      withSequence(
        withTiming(0.84, { duration: 850, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 850, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
  }, [opacity, pulse, reduced, scale]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animStyle}>
      <Svg width={size} height={size} viewBox="0 0 173.548 173.548" fill="none">
        <Defs>
          <ClipPath id={clipId}>
            <Rect width="172" height="172" rx="39.216" />
          </ClipPath>
          <LinearGradient id={gradId} x1="64%" y1="2%" x2="36%" y2="98%">
            <Stop offset="0" stopColor="#1b1d23" />
            <Stop offset="0.58" stopColor="#0d0e12" />
            <Stop offset="1" stopColor="#08090b" />
          </LinearGradient>
        </Defs>
        <G transform="translate(0.774 0.774)" clipPath={`url(#${clipId})`}>
          <Rect width="172" height="172" rx="39.216" fill={`url(#${gradId})`} />
          <Path
            transform="translate(34.8667 40.1321)"
            d="M50.243 .018c11.485-.383 20.622 5.238 26.973 14.507 .942-.419 3.151-1.121 4.218-1.422 5.359-1.471 11.543-3.477 17.066-2.035 3.236 .844 4.465 3.931 3.382 6.945-1.465 4.081-4.93 7.69-8.019 10.643-5.636 5.386-12.046 10.145-18.47 14.545-10.197 6.946-20.825 13.239-31.819 18.84-11.083 5.525-25.303 12.581-37.979 12.65-4.376-.106-6.896-3.803-4.903-7.726 4.059-7.994 12.979-15.118 19.984-20.492l-.007-10.998c-.001-2.197-.079-5.024 .095-7.158 .521-6.714 3.242-13.068 7.741-18.077 5.821-6.458 13.119-9.757 21.738-10.222z"
            fill="#ffffff"
          />
          <Path
            transform="translate(37.9098 53.5612)"
            d="M89.973 .064c.893-.099 2.129-.077 3.024 .021 .866 .096 1.974 .377 2.519 1.113 .259 .35 .42 1.044 .307 1.431-1.917 6.578-14.689 15.993-19.698 19.755-5.775 4.339-13.645 9.241-19.316 12.712-10.822 6.621-43.288 24.332-55.208 22.523-4.109-1.179 .825-6.772 2.228-8.529 .083 .556 .147 1.15 .416 1.653 .467 .869 1.301 1.461 2.24 1.719 7.966 2.192 33.391-11.203 40.867-15.379 9.457-5.283 39.312-22.998 42.095-33.227 .413-1.516-.055-2.263-.776-3.546 .361-.208 .869-.205 1.302-.246z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(59.5746 43.2675)"
            d="M25.389 .037c.185-.015 .369-.026 .554-.031 7.048-.152 13.877 2.451 19.036 7.257 5.573 5.268 7.93 11.379 8.137 18.934l-2.068 1.595c.146-6.335-1.3-11.781-5.379-16.742-4.17-5.042-10.166-8.227-16.678-8.855-6.593-.685-13.185 1.303-18.301 5.518-5.491 4.541-8.03 10.108-8.683 17.084-.004 .2-.006 .401-.008 .602-.044 6.187-.189 11.377 4.59 16.087 4.96 4.887 9.517 4.477 15.765 4.49-7.038 3.978-14.329 7.49-21.826 10.514-.072-8.24 .264-16.994-.346-25.149-.649-8.675 .222-15.595 6.225-22.402 4.952-5.615 11.568-8.455 18.982-8.902z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(90.9362 60.7717)"
            d="M3.719 0c.737 .062 1.403 .195 2.051 .569 .785 .451 1.39 1.184 1.612 2.067 .48 1.898 .502 10.795-.437 12.291-.621 .989-1.612 1.456-2.707 1.722-2.052-.083-3.811-.954-4.077-3.218-.305-2.594-.071-5.324-.133-7.936-.07-2.94 .462-4.997 3.691-5.495z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(73.5811 60.7695)"
            d="M3.568 0c.68 .016 1.373 .143 1.981 .455 .856 .44 1.515 1.162 1.79 2.093 .534 1.8 .57 10.641-.295 12.225-.578 1.058-1.54 1.539-2.656 1.856-4.768 .089-4.492-4.082-4.307-7.593 .191-3.625-1.316-8.104 3.487-9.036z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(44.4122 90.2563)"
            d="M10.928 0c.344 .508 .211 9.88 .211 11.25-3.077 .949-7.532 2.493-10.706 1.838-2.757-2.591 8.48-11.522 10.495-13.088z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(113.4029 55.1782)"
            d="M7.03 .163c9.988-1.534-.601 8.186-2.889 10.166l-1.186 1.005c-.515-3.274-1.511-6.454-2.955-9.437 2.412-.838 4.493-1.471 7.03-1.734z"
            fill="#0d0e12"
          />
          <Path
            transform="translate(58.3086 82.3713)"
            d="M58.135 0l.162 .224c.146 2.422 .065 6.374 .028 8.859-.091 5.772 .487 11.74-.94 17.324-2.05 7.935-7.166 14.731-14.223 18.898-6.951 4.094-15.248 5.247-23.052 3.203-8.219-2.128-14.72-7.487-18.994-14.737l-1.116-2.066c1.451-.596 2.932-1.17 4.392-1.749 1.703 3.032 3.132 5.221 5.676 7.667 4.915 4.742 11.517 7.33 18.345 7.191 6.832-.192 13.308-3.091 18.004-8.059 4.235-4.412 6.806-10.159 7.274-16.258 .184-2.204 .118-4.939 .117-7.195 .016-3.403-.001-6.807-.054-10.209l4.381-3.093z"
            fill="#ffffff"
          />
        </G>
        <Path
          transform="translate(0.774 0.774)"
          d="M39.216 172.774c-22.086 0-39.99-17.904-39.99-39.99v-93.568c0-22.086 17.904-39.99 39.99-39.99v1.548c-21.231 0-38.442 17.211-38.442 38.442v93.568c0 21.231 17.211 38.442 38.442 38.442M172.774 132.784c0 22.086-17.904 39.99-39.99 39.99h-93.568c-22.086 0-39.99-17.904-39.99-39.99h1.548c0 21.231 17.211 38.442 38.442 38.442h93.568c21.231 0 38.442-17.211 38.442-38.442M132.784-.774c22.086 0 39.99 17.904 39.99 39.99v93.568c0 22.086-17.904 39.99-39.99 39.99v-1.548c21.231 0 38.442-17.211 38.442-38.442v-93.568c0-21.231-17.211-38.442-38.442-38.442M-.774 39.216c0-22.086 17.904-39.99 39.99-39.99h93.568c22.086 0 39.99 17.904 39.99 39.99h-1.548c0-21.231-17.211-38.442-38.442-38.442h-93.568c-21.231 0-38.442 17.211-38.442 38.442z"
          fill="#ffffff"
          fillOpacity="0.16"
        />
      </Svg>
    </Animated.View>
  );
}
