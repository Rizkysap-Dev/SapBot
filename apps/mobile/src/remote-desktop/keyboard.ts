import type { RemoteDesktopInput } from "@sapbot/contracts";
export type KeyboardInput = Extract<RemoteDesktopInput, { type: "keyboard" }>;
export type Modifier = "command" | "control";

// A non-empty native value lets software keyboards delete even before typing.
// Keep multiple sentinels so repeated Backspace works between native updates.
export const sentinel = "\u200b".repeat(16);

export function press(key: string, modifier?: Modifier): KeyboardInput {
  return { type: "keyboard", action: "press_keys", keys: modifier ? [modifier, key] : [key] };
}

// Only the change event sends input. iOS and Android can also fire onKeyPress
// for the same edit, and IMEs can replace a suffix in a single change.
export function keyboardDiff(previous: string, next: string, modifier?: Modifier): KeyboardInput[] {
  const before = Array.from(previous);
  const after = Array.from(next);
  let i = 0;
  while (i < before.length && before[i] === after[i]) i++;
  const actions: KeyboardInput[] = [];
  const key = (name: string) => {
    actions.push(press(name, modifier));
    modifier = undefined;
  };
  for (let j = i; j < before.length; j++) key("backspace");
  let text = "";
  const flush = () => {
    if (text) actions.push({ type: "keyboard", action: "type", text });
    text = "";
  };
  for (const ch of after.slice(i).join("").replace(/\r\n?/g, "\n")) {
    if (ch === "\n" || ch === "\t" || modifier) {
      flush();
      key(ch === "\n" ? "return" : ch === "\t" ? "tab" : ch === " " ? "space" : ch.toLowerCase());
    } else {
      if (text.length + ch.length > 10_000) flush();
      text += ch;
    }
  }
  flush();
  return actions;
}
