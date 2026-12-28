import Svg, { Circle, Line, Path, Polyline, Rect } from "react-native-svg";

export type MobileIconName =
  | "compass"
  | "message-square"
  | "users"
  | "eye-off"
  | "monitor"
  | "settings"
  | "chevron-right"
  | "chevron-left"
  | "qr-code"
  | "pointer"
  | "arrow-up"
  | "plus"
  | "mic"
  | "check"
  | "x"
  | "rotate-ccw"
  | "trash"
  | "lock"
  | "unlock"
  | "star"
  | "keyboard"
  | "terminal"
  | "paperclip"
  | "play"
  | "video"
  | "file-text"
  | "alert-triangle"
  | "refresh-cw"
  | "bell"
  | "layers"
  | "database"
  | "search"
  | "shield"
  | "sliders"
  | "key"
  | "plug";

interface MobileIconProps {
  name: MobileIconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export function MobileIcon({ name, size = 18, color = "#FFFFFF", strokeWidth = 1.9 }: MobileIconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none" as const,
  };

  switch (name) {
    case "compass":
      return (
        <Svg {...common}>
          <Circle cx="12" cy="12" r="9.5" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M15.8 8.2L13.7 13.7L8.2 15.8L10.3 10.3L15.8 8.2Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "message-square":
      return (
        <Svg {...common}>
          <Path
            d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "users":
      return (
        <Svg {...common}>
          <Path
            d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx="9" cy="7" r="4" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M22 21v-2a4 4 0 0 0-3-3.87"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M16 3.13a4 4 0 0 1 0 7.75"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "eye-off":
      return (
        <Svg {...common}>
          <Path
            d="M3 3l18 18M10 5.25c5.2-1 9.5 2.4 12 6.75a19 19 0 0 1-3.2 4.1M6.2 6.6C4.4 8 3 10 2 12c3 5.2 8.3 9.1 14.8 5.4M9.9 9.9a3 3 0 0 0 4.2 4.2"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "monitor":
      return (
        <Svg {...common}>
          <Rect x="2" y="3" width="20" height="14" rx="2" stroke={color} strokeWidth={strokeWidth} />
          <Line
            x1="8"
            y1="21"
            x2="16"
            y2="21"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Line
            x1="12"
            y1="17"
            x2="12"
            y2="21"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "settings":
      return (
        <Svg {...common}>
          <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "chevron-right":
      return (
        <Svg {...common}>
          <Polyline
            points="9 18 15 12 9 6"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "chevron-left":
      return (
        <Svg {...common}>
          <Polyline
            points="15 18 9 12 15 6"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "qr-code":
      return (
        <Svg {...common}>
          <Rect x="3" y="3" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
          <Rect x="15" y="3" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
          <Rect x="3" y="15" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M15 15h2v2h-2zM19 15h2v4h-2zM15 19h4v2h-4zM11 5v2M11 11v2M5 11h2M11 17v4"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "pointer":
      return (
        <Svg {...common}>
          <Path
            d="M9 9l5 12 1.8-5.2L21 14 9 9Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <Path
            d="M7.2 2.2 8 5.1M1 9l2.9-.8M3.9 3.9l2.1 2.1"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "arrow-up":
      return (
        <Svg {...common}>
          <Line
            x1="12"
            y1="19"
            x2="12"
            y2="5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Polyline
            points="5 12 12 5 19 12"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "plus":
      return (
        <Svg {...common}>
          <Line
            x1="12"
            y1="5"
            x2="12"
            y2="19"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Line
            x1="5"
            y1="12"
            x2="19"
            y2="12"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "mic":
      return (
        <Svg {...common}>
          <Rect x="9" y="2" width="6" height="11" rx="3" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M19 10v2a7 7 0 0 1-14 0v-2"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Line
            x1="12"
            y1="19"
            x2="12"
            y2="22"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "check":
      return (
        <Svg {...common}>
          <Polyline
            points="20 6 9 17 4 12"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "x":
      return (
        <Svg {...common}>
          <Line
            x1="18"
            y1="6"
            x2="6"
            y2="18"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Line
            x1="6"
            y1="6"
            x2="18"
            y2="18"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "rotate-ccw":
      return (
        <Svg {...common}>
          <Path
            d="M3 12a9 9 0 1 0 3-6.7L3 8"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Polyline
            points="3 3 3 8 8 8"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "trash":
      return (
        <Svg {...common}>
          <Path
            d="M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "lock":
      return (
        <Svg {...common}>
          <Rect x="4" y="11" width="16" height="10" rx="2" stroke={color} strokeWidth={strokeWidth} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </Svg>
      );
    case "unlock":
      return (
        <Svg {...common}>
          <Rect x="4" y="11" width="16" height="10" rx="2" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M8 11V7a4 4 0 0 1 7.6-1.7"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "star":
      return (
        <Svg {...common}>
          <Path
            d="M12 2.8l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2L3 9.4l6.2-.9L12 2.8Z"
            fill={color}
            stroke={color}
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "keyboard":
      return (
        <Svg {...common}>
          <Rect x="2" y="5" width="20" height="14" rx="2" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 15h8"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "terminal":
      return (
        <Svg {...common}>
          <Polyline
            points="4 17 10 11 4 5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line
            x1="12"
            y1="19"
            x2="20"
            y2="19"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "paperclip":
      return (
        <Svg {...common}>
          <Path
            d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "play":
      return (
        <Svg {...common}>
          <Path
            d="M7 5l12 7-12 7V5z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "video":
      return (
        <Svg {...common}>
          <Path
            d="M23 7l-7 5 7 5V7z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Rect x="1" y="5" width="15" height="14" rx="2" ry="2" stroke={color} strokeWidth={strokeWidth} />
        </Svg>
      );
    case "file-text":
      return (
        <Svg {...common}>
          <Path
            d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Polyline
            points="14 2 14 8 20 8"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line
            x1="16"
            y1="13"
            x2="8"
            y2="13"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Line
            x1="16"
            y1="17"
            x2="8"
            y2="17"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "alert-triangle":
      return (
        <Svg {...common}>
          <Path
            d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line
            x1="12"
            y1="9"
            x2="12"
            y2="13"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Circle cx="12" cy="17" r="0.8" fill={color} />
        </Svg>
      );
    case "refresh-cw":
      return (
        <Svg {...common}>
          <Polyline
            points="23 4 23 10 17 10"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "bell":
      return (
        <Svg {...common}>
          <Path
            d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M13.73 21a2 2 0 0 1-3.46 0"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "layers":
      return (
        <Svg {...common}>
          <Path
            d="M12 2L2 7l10 5 10-5-10-5z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M2 17l10 5 10-5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M2 12l10 5 10-5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "database":
      return (
        <Svg {...common}>
          <Path
            d="M4 6c0 1.66 3.58 3 8 3s8-1.34 8-3-3.58-3-8-3-8 1.34-8 3z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M20 12c0 1.66-3.58 3-8 3s-8-1.34-8-3"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "search":
      return (
        <Svg {...common}>
          <Circle cx="11" cy="11" r="7.5" stroke={color} strokeWidth={strokeWidth} />
          <Line
            x1="20.5"
            y1="20.5"
            x2="16.4"
            y2="16.4"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "shield":
      return (
        <Svg {...common}>
          <Path
            d="M12 2.8 4.5 6v5.7c0 4.9 3.2 8.9 7.5 10.3 4.3-1.4 7.5-5.4 7.5-10.3V6L12 2.8Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "sliders":
      return (
        <Svg {...common}>
          <Line x1="4" y1="6" x2="20" y2="6" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Circle cx="9" cy="6" r="2" fill={color} />
          <Line
            x1="4"
            y1="12"
            x2="20"
            y2="12"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Circle cx="15" cy="12" r="2" fill={color} />
          <Line
            x1="4"
            y1="18"
            x2="20"
            y2="18"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Circle cx="10" cy="18" r="2" fill={color} />
        </Svg>
      );
    case "key":
      return (
        <Svg {...common}>
          <Circle cx="8" cy="15" r="4.5" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M11.3 11.7 19.5 3.5M16.5 6.5l2.5 2.5M14 9l2.2 2.2"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "plug":
      return (
        <Svg {...common}>
          <Path
            d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
  }
}
