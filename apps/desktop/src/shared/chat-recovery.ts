import type { Message, ProviderAvailability } from "@sapbot/contracts";

type Translate = (en: string, id: string) => string;

export function providerGuidance(
  provider: ProviderAvailability | undefined,
  id: string,
  model: string,
  t: Translate,
) {
  const name = provider?.displayName ?? id;
  if (id === "ollama" || id === "lmstudio") {
    if (!provider?.available) {
      return id === "ollama"
        ? t(
            "Install Ollama if needed, then start it with ollama serve.",
            "Pasang Ollama bila perlu, lalu jalankan ollama serve.",
          )
        : t(
            "Start the local model server and check its address.",
            "Jalankan server model lokal dan periksa alamatnya.",
          );
    }
    const matches = provider.detectedModels?.some(
      (item) =>
        item === model || (id === "ollama" && item.replace(/:latest$/, "") === model.replace(/:latest$/, "")),
    );
    if (matches === false || (!provider.detectedModels && provider.modelSource === "catalog")) {
      return t(
        `Load ${model} in ${name} or select an installed model.`,
        `Muat ${model} di ${name} atau pilih model yang sudah terpasang.`,
      );
    }
    return null;
  }
  if (provider?.available && provider.configured) return null;
  return provider?.configured
    ? t(`Check the connection to ${name}.`, `Periksa koneksi ke ${name}.`)
    : t(`Connect ${name} in provider settings.`, `Hubungkan ${name} di pengaturan penyedia.`);
}

export function describeChatFailure(error: string | null, interrupted: boolean, t: Translate) {
  const text = error ?? "";
  const wait = text.match(
    /(?:retry[-_ ]?after|try again in)["'\s:=]*(\d{1,6})(?:\s*(ms|seconds?|s|minutes?|m))?/i,
  );
  const seconds = wait
    ? Math.ceil(Number(wait[1]) * (wait[2] === "ms" ? 0.001 : wait[2]?.startsWith("m") ? 60 : 1))
    : 0;
  // Only display stable error references and status codes, never provider payloads.
  const reference =
    text.match(
      /\[((?:auth|http|net|errno|provider|runtime|validation|security|fs|sqlite)\/[a-z0-9_/]{1,64})\]/i,
    )?.[1] ?? text.match(/\b(?:4\d\d|5\d\d|ECONNREFUSED|ENOTFOUND|ETIMEDOUT)\b/i)?.[0];
  if (interrupted)
    return {
      reference,
      seconds: 0,
      summary: t(
        "Response interrupted. Check completed work before retrying.",
        "Respons terhenti. Periksa pekerjaan yang sudah selesai sebelum mencoba lagi.",
      ),
    };
  if (/\b429\b|rate[_ -]?limit|too many requests/i.test(text)) {
    return { reference, seconds, summary: t("Request limit reached.", "Batas permintaan tercapai.") };
  }
  if (/\b40[13]\b|auth\/|unauthorized|invalid[_ ]api[_ ]key/i.test(text)) {
    return {
      reference,
      seconds: 0,
      summary: t(
        "Sign in again or check your provider credentials.",
        "Masuk kembali atau periksa kredensial penyedia.",
      ),
    };
  }
  if (/offline|fetch failed|network|net\/timeout|ECONN|ENOTFOUND|ETIMEDOUT|timed out/i.test(text)) {
    return {
      reference,
      seconds: 0,
      summary: t(
        "Check your network and the provider connection before retrying.",
        "Periksa jaringan dan koneksi penyedia sebelum mencoba lagi.",
      ),
    };
  }
  return {
    reference,
    seconds: 0,
    summary: t(
      "Response failed. Check the task and any completed actions before retrying.",
      "Respons gagal. Periksa tugas dan tindakan yang sudah selesai sebelum mencoba lagi.",
    ),
  };
}

export function originalPrompt(messages: Message[], target: Message) {
  const index = messages.findIndex((row) => row.id === target.id);
  if (index < 0) return;
  const candidates = messages
    .slice(0, index + 1)
    .filter(
      (row) => row.role === "user" && row.agentId === target.agentId && row.threadId === target.threadId,
    );
  return target.role === "assistant" && target.replyToMessageId
    ? candidates.find((row) => row.id === target.replyToMessageId)
    : candidates.at(-1);
}
