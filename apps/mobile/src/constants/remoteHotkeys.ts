export type PointerMode = "click" | "double_click" | "right_click" | "move" | "scroll_up" | "scroll_down";

export interface RunningMacApp {
  name: string;
  bundleId: string | null;
  active: boolean;
}

export interface HotkeyItem {
  label: string;
  keys: string[];
}

export const QUICK_LAUNCH_APPS = [
  "Finder",
  "Safari",
  "Google Chrome",
  "Terminal",
  "Visual Studio Code",
  "Notes",
];
export const LINUX_QUICK_LAUNCH_APPS = ["Chromium", "Terminal"];

export const MAC_STRIP_HOTKEYS: HotkeyItem[] = [
  { label: "Cmd+Tab", keys: ["command", "tab"] },
  { label: "Cmd+`", keys: ["command", "grave"] },
  { label: "Mission Ctrl", keys: ["control", "up"] },
  { label: "Cmd+Space", keys: ["command", "space"] },
  { label: "Cmd+W", keys: ["command", "w"] },
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Cmd+V", keys: ["command", "v"] },
];

export const LINUX_STRIP_HOTKEYS: HotkeyItem[] = [
  { label: "Alt+Tab", keys: ["alt", "tab"] },
  { label: "Ctrl+W", keys: ["control", "w"] },
  { label: "Ctrl+T", keys: ["control", "t"] },
  { label: "Ctrl+L", keys: ["control", "l"] },
  { label: "Ctrl+A", keys: ["control", "a"] },
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Ctrl+V", keys: ["control", "v"] },
];

export const MAC_SHEET_HOTKEYS: HotkeyItem[] = [
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Cmd+Tab", keys: ["command", "tab"] },
  { label: "Cmd+`", keys: ["command", "grave"] },
  { label: "Ctrl+↑", keys: ["control", "up"] },
  { label: "Cmd+Space", keys: ["command", "space"] },
  { label: "Cmd+A", keys: ["command", "a"] },
  { label: "Cmd+C", keys: ["command", "c"] },
  { label: "Cmd+V", keys: ["command", "v"] },
  { label: "Cmd+Z", keys: ["command", "z"] },
  { label: "Cmd+W", keys: ["command", "w"] },
  { label: "Cmd+Q", keys: ["command", "q"] },
];

export const LINUX_SHEET_HOTKEYS: HotkeyItem[] = [
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Alt+Tab", keys: ["alt", "tab"] },
  { label: "Ctrl+L", keys: ["control", "l"] },
  { label: "Ctrl+T", keys: ["control", "t"] },
  { label: "Ctrl+Shift+T", keys: ["control", "shift", "t"] },
  { label: "Ctrl+A", keys: ["control", "a"] },
  { label: "Ctrl+C", keys: ["control", "c"] },
  { label: "Ctrl+V", keys: ["control", "v"] },
  { label: "Ctrl+Z", keys: ["control", "z"] },
  { label: "Ctrl+W", keys: ["control", "w"] },
  { label: "Alt+F4", keys: ["alt", "F4"] },
];

export const ZOOM_PRESETS = [1, 2, 3, 4] as const;
export const MAX_FS_ZOOM = 5;
