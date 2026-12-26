import { type BrandSvgShape, resolveBrandIconSpec } from "@sapbot/contracts";
import { View } from "react-native";
import Svg, { Circle, Path, Polygon, Rect } from "react-native-svg";
import { useHorizonPalette } from "../theme";
import { MobileIcon } from "./MobileIcons";

export interface MobileBrandIconProps {
  name: string;
  size?: number;
  variant?: "badge" | "glyph";
  tone?: "color" | "mono";
  fallbackColor?: string;
}

function renderNativeShape(shape: BrandSvgShape, idx: number, useMono: boolean, defaultFill: string) {
  const fill = useMono ? defaultFill : (shape.fill ?? defaultFill);
  const opacity = shape.opacity;
  switch (shape.tag) {
    case "path":
      return <Path key={idx} d={shape.d} fill={fill} fillRule={shape.fillRule} opacity={opacity} />;
    case "circle":
      return <Circle key={idx} cx={shape.cx} cy={shape.cy} r={shape.r} fill={fill} opacity={opacity} />;
    case "rect":
      return (
        <Rect
          key={idx}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          fill={fill}
          opacity={opacity}
        />
      );
    case "polygon":
      return <Polygon key={idx} points={shape.points} fill={fill} opacity={opacity} />;
  }
}

/**
 * Renders an official self-hosted SVG brand logo on Mobile (`react-native-svg`)
 * from `@sapbot/contracts`, supporting both full-color and monochrome tones.
 */
export function MobileBrandIcon({
  name,
  size = 18,
  variant = "badge",
  tone = "color",
  fallbackColor,
}: MobileBrandIconProps) {
  const palette = useHorizonPalette();
  const spec = resolveBrandIconSpec(name);
  const useMono = tone === "mono" || Boolean(spec?.mono);
  const monoFill = palette.text;
  const glyphSize = variant === "badge" ? Math.round(size * 0.62) : size;

  const glyph = spec ? (
    <Svg width={glyphSize} height={glyphSize} viewBox={spec.viewBox} fill="none">
      {spec.shapes.map((shape, idx) =>
        renderNativeShape(shape, idx, useMono, useMono ? monoFill : spec.color),
      )}
    </Svg>
  ) : (
    <MobileIcon name="layers" size={glyphSize} color={fallbackColor ?? palette.textMuted} />
  );

  if (variant === "glyph") {
    return (
      <View
        style={{
          width: size,
          height: size,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {glyph}
      </View>
    );
  }

  const badgeSize = Math.max(24, size);
  const accent = spec && !useMono ? spec.color : !spec && tone !== "mono" ? fallbackColor : undefined;

  return (
    <View
      style={{
        width: badgeSize,
        height: badgeSize,
        borderRadius: Math.round(badgeSize * 0.28),
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: accent ? (spec?.multicolor ? palette.borderStrong : `${accent}44`) : palette.border,
        backgroundColor: accent ? (spec?.multicolor ? palette.surface : `${accent}1A`) : palette.surface,
      }}
    >
      {glyph}
    </View>
  );
}
