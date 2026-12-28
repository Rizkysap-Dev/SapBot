import { type ComponentRef, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useI18n } from "../../i18n";
import {
  type KeyboardInput,
  keyboardDiff,
  type Modifier,
  press,
  sentinel,
} from "../../remote-desktop/keyboard";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";

export function RemoteKeyboardToolbar({
  target,
  styles,
  send,
  paste,
  close,
}: {
  target: string;
  styles: RemoteDesktopStyles;
  send: (input: KeyboardInput) => void;
  paste: () => void;
  close: () => void;
}) {
  const { strings, t } = useI18n();
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const previous = useRef(sentinel);
  const [value, setValue] = useState(sentinel);
  const [modifier, setModifier] = useState<Modifier>();
  const sticky = useRef<Modifier | undefined>(undefined);
  const arm = (key?: Modifier) => {
    sticky.current = key;
    setModifier(key);
    field.current?.focus();
  };
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = Keyboard.addListener("keyboardDidHide", close);
    return () => sub.remove();
  }, [close]);

  const change = (text: string) => {
    const actions = keyboardDiff(previous.current, text, sticky.current);
    if (actions.length) arm();
    for (const action of actions) send(action);
    // Bound local history without clearing the native field after each keystroke.
    previous.current = text.length < 8 || text.length > 256 ? sentinel : text;
    setValue(previous.current);
  };
  const key = (label: string, action: () => void, selected = false, description = label) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={description}
      accessibilityState={{ selected }}
      onPress={action}
      style={[styles.key, selected && styles.selected]}
    >
      <Text style={[styles.chipText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
  const shortcut = (label: string, name: string, description?: string) =>
    key(
      label,
      () => {
        send(press(name, sticky.current));
        arm();
      },
      false,
      description,
    );
  return (
    <View style={[styles.bar, { gap: 4, paddingVertical: 4 }]}>
      <TextInput
        ref={field}
        autoFocus
        multiline
        submitBehavior="newline"
        caretHidden
        contextMenuHidden
        accessibilityLabel={t("rdLiveKeyboard", { target })}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="off"
        importantForAutofill="no"
        textContentType="none"
        keyboardType="default"
        value={value}
        onChangeText={change}
        style={{ position: "absolute", width: 1, height: 1, opacity: 0, padding: 0 }}
      />
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {shortcut("Esc", "escape")}
        {shortcut("Tab", "tab")}
        {key("Cmd", () => arm(modifier === "command" ? undefined : "command"), modifier === "command")}
        {key("Ctrl", () => arm(modifier === "control" ? undefined : "control"), modifier === "control")}
        {shortcut("←", "left", strings.rdDirectionLeft)}
        {shortcut("↑", "up", strings.rdDirectionUp)}
        {shortcut("↓", "down", strings.rdDirectionDown)}
        {shortcut("→", "right", strings.rdDirectionRight)}
      </ScrollView>
      {key(strings.rdPasteBtn, () => {
        arm();
        paste();
      })}
      {key(strings.done, close)}
    </View>
  );
}
