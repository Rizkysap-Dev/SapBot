/**
 * Pure keyboard shortcut helper for multi-line controls and forms.
 * Triggers form submission on Cmd+Enter (macOS) or Ctrl+Enter outside IME composition.
 */
export function isSubmitShortcut(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  nativeEvent?: { isComposing?: boolean };
}): boolean {
  return !e.nativeEvent?.isComposing && e.key === "Enter" && (e.metaKey || e.ctrlKey);
}
