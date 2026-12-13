import { Alert, Platform } from "react-native";

/**
 * Displays the mandatory 4-risk Turbo Mode warning confirmation via native Alert
 * (avoiding nested RN <Modal> touch freezes) and resolves true only if acknowledged.
 */
export function confirmTurboModeEnable(options: {
  language: "id" | "en";
  scope: "agent" | "global";
  targetName?: string;
}): Promise<boolean> {
  const { language, scope, targetName } = options;
  const isEn = language === "en";
  const title =
    scope === "global"
      ? isEn
        ? "Enable Global Turbo Mode?"
        : "Aktifkan Mode Turbo Global?"
      : isEn
        ? `Enable Turbo Mode for ${targetName || "Agent"}?`
        : `Aktifkan Mode Turbo untuk ${targetName || "Agen"}?`;

  const message = isEn
    ? [
        "Understand these 4 risks before enabling:",
        "1. No confirmation prompts: dangerous shell commands and external writes (email, LinkedIn, Calendar, destructive MCP) run automatically, including in background Routines.",
        "2. External actions cannot be undone by Checkpoints.",
        "3. Higher prompt-injection risk from external webpages/emails.",
        "4. Use Budget Cap, Docker Sandbox, or red ESTOP anytime to stay safe.",
        "",
        "Hard blocks (sapbot.db, .vault-key, /etc/sudoers, rm -rf /, excludedFolders, Governance, guest boundaries, ESTOP) stay locked.",
      ].join("\n")
    : [
        "Pahami 4 risiko sebelum mengaktifkan:",
        "1. Tanpa konfirmasi ulang: shell berisiko & aksi luar (kirim Email, LinkedIn, Kalender, MCP destruktif) berjalan otomatis, termasuk di Rutinitas latar belakang.",
        "2. Aksi eksternal tidak bisa dibatalkan oleh Checkpoints.",
        "3. Risiko prompt injection lebih tinggi dari web/email/dokumen.",
        "4. Disarankan pasang Budget Cap, Docker Sandbox, dan gunakan tombol ESTOP kapan saja.",
        "",
        "Larangan mutlak (sapbot.db, .vault-key, /etc/sudoers, rm -rf /, excludedFolders, Tata Kelola, batas tamu, ESTOP) tetap terkunci.",
      ].join("\n");

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    if (Platform.OS === "web") {
      const confirmFn = (globalThis as { confirm?: (msg: string) => boolean }).confirm;
      if (typeof confirmFn === "function") {
        done(confirmFn(`${title}\n\n${message}`));
        return;
      }
    }
    Alert.alert(
      title,
      message,
      [
        { text: isEn ? "Cancel" : "Batal", style: "cancel", onPress: () => done(false) },
        {
          text: isEn ? "Enable Turbo" : "Aktifkan Turbo",
          style: "destructive",
          onPress: () => done(true),
        },
      ],
      { cancelable: true, onDismiss: () => done(false) },
    );
  });
}
